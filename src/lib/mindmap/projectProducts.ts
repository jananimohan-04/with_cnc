// The separate Argus products (each its own branch, like Retail), with their areas and features, for the BI Mind Map
// (read from each product's screens: src/pages/chat, telecrm, simcalls, whatsapp and src/modules/ai-attendance).

export interface TreeItem { title: string; description?: string; children?: TreeItem[] }

type Spec = [title: string, description: string, areas: [area: string, features: string[]][]];

const SPECS: Spec[] = [
  ['BI Chat', 'Team chat, voice / video calls and meetings for the company', [
    ['Conversations', ['One-to-one chat with a colleague', 'Company group chats', 'Filter: All, Direct, Groups, Unread', 'Colleagues with online status', 'Online and last seen time', 'Unread counts and desktop notifications']],
    ['Messaging', ['Text with quick emoji reactions', 'Attach files and whole folders', 'Reply, forward, edit or delete', 'Pin and unpin important messages', 'Search within a conversation', 'Preview images and documents inline']],
    ['Voice & Video Calls', ['Voice or video call from a chat', 'Accept or decline with ringtone', 'Mute, camera off, switch camera', 'Camera effects: brightness, blur', 'Full-screen call view', 'Calls recorded with live transcript', 'Call log in admin audit logs']],
    ['Meetings', ['Schedule Google Meet, video, audio, in-person', 'Pick participants and reminder time', 'Automatic reminders with chime', 'Join Google Meet or copy the link', 'Add to calendar (.ics)', 'Accept, decline or cancel']],
    ['Chat Info Panel', ['Contact overview: email, mobile', 'Shared media gallery', 'Shared documents with download', 'Shared folders', 'Meetings of the conversation']],
  ]],
  ['Tele CRM', 'Cloud telephony CRM for telecallers, calls and follow-ups', [
    ['Dashboard', ['Total, incoming, outgoing, missed calls', 'Average and total talk time', 'Calls by day and call status charts', 'Telecaller performance table', 'Filter by telecaller and status']],
    ['Phone', ['Dial from the browser or own mobile', 'Incoming calls ring on any page', 'Mute, hang up or transfer a live call', 'Wrap-up: outcome, notes, follow-up', 'Recent calls with one-tap call back', 'Connect and verify your mobile']],
    ['Contacts & Follow-ups', ['Add, edit and search contacts', 'Filter by type, status, assigned person', 'Bulk assign contacts to a telecaller', 'Contact history with notes and calls', 'Schedule follow-up calls', 'Follow-ups due today / upcoming']],
    ['Call History', ['Filter by direction, status, telecaller', 'Play recordings (private 5-min link)', 'Download or delete recordings', 'Notes, outcome and transfers per call', 'Export call history']],
    ['Team & Settings', ['Add telecallers and supervisors', 'Rights: call, receive, listen', 'Routing: assigned, ring all, round robin', 'Special routing rules per caller', 'Recording policy and retention', 'Cloud phone and business numbers', 'Auto follow-up for missed calls']],
  ]],
  ['SIM Calls', 'Company SIM call logs and recordings from staff Android phones', [
    ['Android App', ['Choose the company SIM on the phone', 'Call history synced every 15 minutes', 'Dialer recordings uploaded automatically', 'Send now, change SIM or stop syncing', 'Call through the company SIM', 'Guided permissions per phone brand']],
    ['Call Log', ['Totals: calls, in, out, missed, talk time', 'Filter by type, person and dates', 'Search by name or number', 'Play call recordings', 'Export calls to CSV', 'Delete a call']],
    ['Call Detail & AI Transcripts', ['Transcript in Auto, Tamil, Hindi', 'Recorded calls transcribed one by one', 'AI summary of the call in English', 'Translate the transcript to English', 'Copy transcript and summary', 'Redo in another language']],
    ['Sharing', ['Share a call with a note', 'Shared with me inbox', 'Who a call is shared with']],
    ['Manager Controls', ["Whole company's calls", 'Connected phones and last sync', 'Recording check: phones not recording', 'Keep recordings and retention days', 'Old recordings auto-deleted daily']],
  ]],
  ['WhatsApp', 'Company WhatsApp inbox, bulk messages and auto-replies', [
    ['Chats', ['Inbox: all, unread, groups, archived', 'New chat by mobile number', 'Search chats and messages', 'Pin, archive, mute, mark unread, label', 'Block contact, clear or delete chat']],
    ['Messaging', ['Text, photo, video, file, voice note', 'Location, contact card or poll', 'Reply, react, forward, edit, copy', 'Pin, star, delete for everyone', 'Message info: who read it']],
    ['Bulk Send & Templates', ['Pick customers or paste numbers', 'Personalised {{name}} messages', 'Paced sending with live progress', 'Save and reuse templates']],
    ['Auto-replies', ['Keyword-based automatic replies', 'Create, edit, switch rules on / off', 'Reply in groups too (optional)']],
    ['Groups, Contacts & Numbers', ['Create groups, add / remove members', 'Group admins and invite link', 'Admin-only send / edit settings', 'Contacts, blocked list, WhatsApp check', 'Link several numbers by QR code', 'Unlink a number; status view']],
  ]],
  ['AI Attendance', 'Face-recognition attendance, leave and payroll', [
    ['AI Kiosk & Dashboard', ['Contactless face recognition kiosk', 'Liveness check against photo spoofs', 'Auto check-in / check-out with chime', 'Live attendance overview and charts', 'Spoken daily attendance briefing', 'Department summary, improper entries']],
    ['Employees', ['Add, edit and delete employees', 'Enroll face biometrics', 'Grid or list view with search', 'Export CSV, Excel, PDF or print', 'Employee quota and leave balances']],
    ['Attendance & Leave', ['Live punch report by date range', 'Proper / improper hours reports', 'Manual entry and punch overrides', 'Approve or reject leave requests', 'Company leaves and holidays calendar', 'Export to Excel / PDF']],
    ['Payroll & Finance', ['Salary, bonus, incentive payments', 'Pay by cash, bank, UPI or cheque', 'Salary advances with recovery', 'Balance report: advance and net due', 'Monthly payslips and print', 'Monthly salary report (CSV)']],
    ['Shift & Geofence Settings', ['Shift times and late grace window', 'Full-day and half-day hours', 'GPS geofence with allowed radius', 'Face match threshold, anti-spoofing']],
  ]],
];

export const BI_PRODUCTS: TreeItem[] = SPECS.map(([title, description, areas]) => ({
  title,
  description,
  children: areas.map(([area, features]) => ({ title: area, children: features.map((f) => ({ title: f })) })),
}));
