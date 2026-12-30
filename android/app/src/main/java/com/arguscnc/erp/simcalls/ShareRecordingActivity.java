package com.arguscnc.erp.simcalls;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ContentResolver;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Bundle;
import android.provider.OpenableColumns;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * "Share" a call recording to Argus. Google's Phone app keeps its recordings locked inside itself, so the automatic
 * search (SimCallRecordings) can never see them; its Share button is the only way out. The person picks which
 * company-SIM call the recording belongs to (the likely one is already ticked) and it is saved on that call in BI.
 */
public class ShareRecordingActivity extends Activity {
    private static final long MAX_BYTES = 50L * 1024 * 1024;
    private File file;
    private AlertDialog dialog;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Uri uri = sharedFile(getIntent());
        SharedPreferences p = SimCallSync.prefs(this);
        if (uri == null) { say("This is not a recording Argus can read."); return; }
        if (!SimCallSync.isConnected(this)) { say("Open Argus first and choose the company SIM in CRM → Call Reports → Calls. Then share the recording again."); return; }
        if (!SimCallSync.can(this, Manifest.permission.READ_CALL_LOG)) { say("Allow \"Call logs\" for Argus in the phone's Settings → Apps → Argus → Permissions. Then share the recording again."); return; }
        busy("Opening the recording…");
        new Thread(() -> prepare(uri, p)).start();
    }

    @SuppressWarnings("deprecation")
    private Uri sharedFile(Intent i) {
        if (i == null || !Intent.ACTION_SEND.equals(i.getAction())) return null;
        Uri u = i.getParcelableExtra(Intent.EXTRA_STREAM);
        // only files handed over by another app, never this app's own files
        if (u == null || !ContentResolver.SCHEME_CONTENT.equals(u.getScheme())) return null;
        String owner = u.getAuthority() == null ? "" : u.getAuthority();
        return owner.contains(getPackageName()) ? null : u;
    }

    /** Copies the shared file (it can only be read while this screen is open) and lists the calls it can belong to. */
    private void prepare(Uri uri, SharedPreferences p) {
        try {
            String name = "";
            try (Cursor c = getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
                if (c != null && c.moveToFirst() && c.getString(0) != null) name = c.getString(0);
            } catch (Exception ignored) { }
            String mime = getContentResolver().getType(uri);
            if (mime == null || !mime.startsWith("audio/")) mime = "audio/mp4";
            String ext = SimCallRecordings.extOf(name, mime);
            file = File.createTempFile("shared-call", "." + ext, getCacheDir());
            long size = 0;
            try (InputStream in = getContentResolver().openInputStream(uri); OutputStream out = new FileOutputStream(file)) {
                byte[] buf = new byte[64 * 1024]; int n;
                while (in != null && (n = in.read(buf)) > 0) {
                    size += n;
                    if (size > MAX_BYTES) { say("This recording is too big (over 50 MB)."); return; }
                    out.write(buf, 0, n);
                }
            }
            if (size == 0) { say("The recording is empty."); return; }
            long durMs = lengthOf(file);

            // the newest calls must be in BI before a recording can be attached to them
            try { SimCallSync.run(getApplicationContext()); } catch (Exception ignored) { }
            JSONArray calls = SimCallSync.recentAnswered(getApplicationContext(), 30, 40);
            if (calls.length() == 0) { say("There is no answered call on the company SIM in the last 30 days."); return; }
            int likely = SimCallRecordings.likelyCall(calls, name, durMs);
            String m = mime, fileName = name;
            runOnUiThread(() -> choose(calls, likely, fileName, m, ext, durMs));
        } catch (Exception e) { say("Could not open the recording. Try sharing it again."); }
    }

    private static long lengthOf(File f) {
        MediaMetadataRetriever r = new MediaMetadataRetriever();
        try {
            r.setDataSource(f.getPath());
            String d = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
            return d == null ? 0 : Long.parseLong(d);
        } catch (Exception e) { return 0; }
        finally { try { r.release(); } catch (Exception ignored) { } }
    }

    private static String length(long sec) { return sec >= 60 ? sec / 60 + "m " + sec % 60 + "s" : sec + "s"; }

    private void choose(JSONArray calls, int likely, String name, String mime, String ext, long durMs) {
        if (gone()) return;
        SimpleDateFormat f = new SimpleDateFormat("dd MMM, h:mm a", Locale.ENGLISH);
        CharSequence[] rows = new CharSequence[calls.length()];
        for (int i = 0; i < rows.length; i++) {
            JSONObject c = calls.optJSONObject(i);
            String who = c.optString("name").isEmpty() ? c.optString("number") : c.optString("name") + " · " + c.optString("number");
            rows[i] = who + "\n" + f.format(new Date(c.optLong("date"))) + " · " + ("incoming".equals(c.optString("type")) ? "Incoming" : "Outgoing") + " · " + length(c.optLong("duration"));
        }
        int[] picked = { likely };
        AlertDialog d = builder()
                .setTitle("Which call is this recording from?" + (durMs > 0 ? " (" + length(durMs / 1000) + ")" : ""))
                .setSingleChoiceItems(rows, likely, (x, i) -> { picked[0] = i; ((AlertDialog) x).getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(true); })
                .setPositiveButton("Save in BI", (x, i) -> save(calls.optJSONObject(picked[0]), mime, ext))
                .setNegativeButton("Cancel", (x, i) -> finish())
                .setOnCancelListener((x) -> finish())
                .create();
        show(d);
        d.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(likely >= 0);
    }

    private void save(JSONObject call, String mime, String ext) {
        if (call == null) { finish(); return; }
        busy("Saving the recording in BI…");
        new Thread(() -> {
            String r = SimCallRecordings.uploadShared(getApplicationContext(), call, file, mime, ext);
            say("done".equals(r) ? "Saved. The recording is now on this call in BI."
                    : "has".equals(r) ? "This call already has a recording in BI."
                    : "missing".equals(r) ? "This call is not in BI (it was made before the SIM was connected)."
                    : "skip".equals(r) ? "Not saved. Recordings are switched off in BI, or this type of file (." + ext + ") is not supported."
                    : "Could not save it. Check the internet and share it again.");
        }).start();
    }

    // ------------------------------------------------------------------ small dialogs
    private AlertDialog.Builder builder() { return new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Light_Dialog_Alert); }

    private boolean gone() { return isFinishing() || isDestroyed(); }

    private void show(AlertDialog d) {
        if (dialog != null) dialog.dismiss();
        dialog = d;
        d.show();
    }

    private void busy(String text) { show(builder().setTitle("Argus BI").setMessage(text).setCancelable(false).create()); }

    private void say(String text) {
        runOnUiThread(() -> {
            if (gone()) return;
            show(builder().setTitle("Argus BI").setMessage(text).setPositiveButton("OK", (x, i) -> finish()).setOnCancelListener((x) -> finish()).create());
        });
    }

    @Override
    protected void onDestroy() {
        if (dialog != null) dialog.dismiss();
        if (file != null && isFinishing()) file.delete();
        super.onDestroy();
    }
}
