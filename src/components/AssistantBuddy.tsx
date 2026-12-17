import { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';

/** What the assistant is doing right now; the character only shows a state that is really happening. */
export type BuddyState = 'idle' | 'listening' | 'thinking' | 'speaking' | 'typing' | 'error';

/** Fired on every spoken word (speech boundary) so the mouth can follow the real voice. */
export const MOUTH_EVENT = 'argus:mouth';

const LABEL: Record<BuddyState, { en: string; ta: string }> = {
  idle: { en: 'Hi!', ta: 'வணக்கம்!' },
  listening: { en: 'Listening…', ta: 'கேட்கிறேன்…' },
  thinking: { en: 'Thinking…', ta: 'யோசிக்கிறேன்…' },
  speaking: { en: 'Speaking…', ta: 'பேசுகிறேன்…' },
  typing: { en: 'Go on…', ta: 'எழுதுங்கள்…' },
  error: { en: 'Try again?', ta: 'மீண்டும்?' },
};
const TIP: Record<BuddyState, { en: string; ta: string }> = {
  idle: { en: 'Hi! What would you like to know?', ta: 'வணக்கம்! என்ன தெரிந்துகொள்ள வேண்டும்?' },
  listening: { en: "I'm listening carefully.", ta: 'கவனமாகக் கேட்கிறேன்.' },
  thinking: { en: 'Sure, let me check that for you.', ta: 'சரி, பார்த்துச் சொல்கிறேன்.' },
  speaking: { en: 'Here is what I found.', ta: 'இதோ நான் கண்டது.' },
  typing: { en: 'Got it, take your time.', ta: 'சரி, நிதானமாக எழுதுங்கள்.' },
  error: { en: "Hmm, that didn't work. Shall we try again?", ta: 'அது சரியாக வரவில்லை. மீண்டும் முயற்சிக்கலாமா?' },
};

// The right arm (from the shoulder) and where the hand ends, for each state (viewBox 0 0 100 120).
const ARM: Record<BuddyState, { d: string; x: number; y: number }> = {
  idle: { d: 'M70 92 Q79 103 74 112', x: 74, y: 112 },
  listening: { d: 'M70 92 Q92 80 87 56', x: 87, y: 56 },     // hand at the headset ear cup
  thinking: { d: 'M70 92 Q68 85 58 79', x: 58, y: 79 },      // hand at the chin
  speaking: { d: 'M70 92 Q88 96 86 81', x: 86, y: 81 },      // an open, explaining hand
  typing: { d: 'M70 92 Q75 104 63 105', x: 63, y: 105 },     // on the little laptop
  error: { d: 'M70 92 Q95 68 77 24', x: 77, y: 24 },         // scratching the head
};
const HEAD: Record<BuddyState, number | number[]> = {
  idle: [-3, 3, -3], listening: 10, thinking: [-8, -11, -8], speaking: [0, -4, 3, 0], typing: 4, error: -7,
};
const LOOK: Record<BuddyState, { x: number; y: number }> = {
  idle: { x: 0, y: 0 }, listening: { x: 2, y: 0 }, thinking: { x: -1.8, y: -2.2 }, speaking: { x: 0, y: 0.3 }, typing: { x: 0, y: 2.2 }, error: { x: 0, y: 1 },
};
const BROW: Record<BuddyState, [string, string]> = {
  idle: ['M32 37 Q39 33.5 45 36.5', 'M55 36.5 Q61 33.5 68 37'],
  listening: ['M32 35.5 Q39 31.5 45 35', 'M55 35 Q61 31.5 68 35.5'],
  thinking: ['M32 35 Q39 31 45 34', 'M55 37 Q61 36 68 37.5'],
  speaking: ['M32 36 Q39 32.5 45 35.5', 'M55 35.5 Q61 32.5 68 36'],
  typing: ['M32 37.5 Q39 35 45 37.5', 'M55 37.5 Q61 35 68 37.5'],
  error: ['M32 38 Q39 37 45 34.5', 'M55 34.5 Q61 37 68 38'],
};

function Eye({ cx, look, blink, sad }: { cx: number; look: { x: number; y: number }; blink: boolean; sad: boolean }) {
  return (
    <motion.g style={{ transformOrigin: `${cx}px 48px` }} animate={{ scaleY: blink ? 0.08 : sad ? 0.82 : 1 }} transition={{ duration: 0.07 }}>
      <ellipse cx={cx} cy="48" rx="7" ry="8.6" fill="#fff" stroke="#e7d6cb" strokeWidth="0.6" />
      <motion.g animate={{ x: look.x, y: look.y }} transition={{ type: 'spring', stiffness: 150, damping: 14 }}>
        <circle cx={cx} cy="49" r="5.4" fill="url(#bud-iris)" />
        <circle cx={cx} cy="49" r="2.7" fill="#120a06" />
        <circle cx={cx + 1.9} cy="46.6" r="1.9" fill="#fff" />
        <circle cx={cx - 1.7} cy="51.2" r="0.9" fill="#fff" opacity="0.85" />
      </motion.g>
      {/* upper lid line and lashes */}
      <path d={`M${cx - 7.4} 46.4 Q${cx} 37.6 ${cx + 7.4} 46.4`} fill="none" stroke="#2a1a12" strokeWidth="1.9" strokeLinecap="round" />
      <path d={`M${cx + (cx < 50 ? -7 : 7)} 45.6 l${cx < 50 ? -1.8 : 1.8} -1.6`} stroke="#2a1a12" strokeWidth="1.3" strokeLinecap="round" />
    </motion.g>
  );
}

/**
 * A friendly animated cartoon companion that sits beside the microphone (SVG moved with framer-motion, no 3D
 * engine). It follows the assistant's real state: it bounces, blinks and looks around when idle; cups its headset
 * while the microphone listens (sound waves grow when a voice is heard); hand on chin while thinking; its mouth
 * moves with the spoken words; it looks down at a laptop while you type; and it scratches its head on an error.
 */
export function AssistantBuddy({ state, hearing = false, lang = 'en', size = 76 }: { state: BuddyState; hearing?: boolean; lang?: 'en' | 'ta'; size?: number }) {
  const still = useReducedMotion();
  const [blink, setBlink] = useState(false);
  const [mouthOpen, setMouthOpen] = useState(0);   // 0 closed … 1 wide open
  const lastWordRef = useRef(0);

  // natural blinking: every 2.2 - 5.5 s, sometimes twice
  useEffect(() => {
    if (still) return;
    let t = 0;
    const next = () => {
      t = window.setTimeout(() => {
        setBlink(true);
        window.setTimeout(() => setBlink(false), 120);
        if (Math.random() < 0.25) window.setTimeout(() => { setBlink(true); window.setTimeout(() => setBlink(false), 110); }, 260);
        next();
      }, 2200 + Math.random() * 3300);
    };
    next();
    return () => window.clearTimeout(t);
  }, [still]);

  // the mouth follows the spoken words when the voice reports them; otherwise it moves in a natural talking rhythm
  useEffect(() => {
    if (state !== 'speaking') { setMouthOpen(0); return; }
    const onWord = () => {
      lastWordRef.current = Date.now();
      setMouthOpen(0.6 + Math.random() * 0.4);
      window.setTimeout(() => setMouthOpen(0.15), 150);
    };
    window.addEventListener(MOUTH_EVENT, onWord);
    const beat = window.setInterval(() => {
      if (Date.now() - lastWordRef.current < 700) return;   // real words are driving it
      setMouthOpen((o) => (o > 0.3 ? 0.1 + Math.random() * 0.15 : 0.45 + Math.random() * 0.55));
    }, 150);
    return () => { window.removeEventListener(MOUTH_EVENT, onWord); window.clearInterval(beat); };
  }, [state]);

  const k = size / 100;                 // px per viewBox unit
  const arm = ARM[state];
  const head = HEAD[state];
  const loop = Array.isArray(head);
  const label = LABEL[state][lang];
  const tip = TIP[state][lang];
  const tone = state === 'error' ? 'text-rose-600' : state === 'listening' ? 'text-red-600' : state === 'idle' ? 'text-slate-400' : 'text-orange-600';
  // the whole body: a soft bounce, quicker and livelier while talking
  const bounce = still ? undefined : state === 'speaking'
    ? { y: [0, -2.2, 0], scaleY: [1, 1.015, 0.985, 1] }
    : state === 'thinking' ? { y: [0, -1, 0] }
    : state === 'error' ? { y: 0 }
    : { y: [0, -1.6, 0], scaleY: [1, 1.012, 1] };

  return (
    <div className="relative flex shrink-0 flex-col items-center select-none" style={{ width: size + 10 }} title={tip} aria-label={tip} role="img">
      <div className="relative" style={{ width: size, height: size * 1.2 }}>
        {/* listening: sound waves at the headset, bigger while a voice is really heard */}
        {state === 'listening' && !still && (
          <span className="pointer-events-none absolute" style={{ left: 92 * k, top: 40 * k }}>
            {[0, 1, 2].map((i) => (
              <motion.span key={i} className="absolute block rounded-full border-2 border-red-400"
                style={{ width: 10 + i * 8, height: 10 + i * 8, left: i * 1.5, top: -i * 4 }}
                animate={{ opacity: hearing ? [0.95, 0] : [0.45, 0], scale: hearing ? [0.6, 1.4] : [0.7, 1.1] }}
                transition={{ duration: hearing ? 0.85 : 1.6, repeat: Infinity, delay: i * 0.22, ease: 'easeOut' }} />
            ))}
          </span>
        )}
        {/* thinking: dots floating in a little thought bubble */}
        {state === 'thinking' && (
          <span className="pointer-events-none absolute flex items-center gap-0.5 rounded-full bg-white px-1.5 py-1 shadow-md ring-1 ring-orange-100" style={{ left: 70 * k, top: -6 }}>
            {[0, 1, 2].map((i) => (
              <motion.span key={i} className="block h-1.5 w-1.5 rounded-full bg-orange-400"
                animate={still ? undefined : { y: [0, -3, 0], opacity: [0.35, 1, 0.35] }} transition={{ duration: 0.9, repeat: Infinity, delay: i * 0.15 }} />
            ))}
          </span>
        )}
        {/* speaking: little sound bars from the headset microphone */}
        {state === 'speaking' && !still && (
          <span className="pointer-events-none absolute flex items-end gap-[2px]" style={{ left: 2, top: 66 * k }}>
            {[0, 1, 2].map((i) => (
              <motion.span key={i} className="block w-[3px] rounded-full bg-orange-400"
                animate={{ height: [3, 10 - i * 2, 4, 8 - i, 3] }} transition={{ duration: 0.75, repeat: Infinity, delay: i * 0.12 }} />
            ))}
          </span>
        )}
        <svg viewBox="0 0 100 120" width={size} height={size * 1.2} className="overflow-visible">
          <defs>
            <radialGradient id="bud-skin" cx="38%" cy="32%" r="75%">
              <stop offset="0%" stopColor="#fff3e8" /><stop offset="55%" stopColor="#ffd5b0" /><stop offset="100%" stopColor="#e9a87f" />
            </radialGradient>
            <radialGradient id="bud-hand" cx="35%" cy="30%" r="80%">
              <stop offset="0%" stopColor="#ffe9d6" /><stop offset="100%" stopColor="#eaa97f" />
            </radialGradient>
            <linearGradient id="bud-hood" x1="0.2" y1="0" x2="0.8" y2="1">
              <stop offset="0%" stopColor="#fdba74" /><stop offset="45%" stopColor="#f97316" /><stop offset="100%" stopColor="#c2410c" />
            </linearGradient>
            <linearGradient id="bud-sleeve" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fb923c" /><stop offset="100%" stopColor="#c2410c" />
            </linearGradient>
            <linearGradient id="bud-hair" x1="0.3" y1="0" x2="0.7" y2="1">
              <stop offset="0%" stopColor="#5b3a26" /><stop offset="60%" stopColor="#3a2418" /><stop offset="100%" stopColor="#24150d" />
            </linearGradient>
            <radialGradient id="bud-iris" cx="45%" cy="35%" r="70%">
              <stop offset="0%" stopColor="#c07a45" /><stop offset="60%" stopColor="#7a4424" /><stop offset="100%" stopColor="#3d2012" />
            </radialGradient>
            <radialGradient id="bud-blush" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#fb7185" stopOpacity="0.55" /><stop offset="100%" stopColor="#fb7185" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="bud-cup" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fdba74" /><stop offset="100%" stopColor="#ea580c" />
            </linearGradient>
          </defs>

          {/* floor shadow: shrinks a little as the body bounces up */}
          <motion.ellipse cx="50" cy="116.5" rx="23" ry="3.4" fill="#0f172a" opacity="0.14"
            animate={still ? undefined : { rx: state === 'speaking' ? [23, 21, 23] : [23, 21.8, 23] }}
            transition={{ duration: state === 'speaking' ? 0.9 : 2.8, repeat: Infinity, ease: 'easeInOut' }} />

          <motion.g style={{ transformOrigin: '50px 116px' }} animate={bounce}
            transition={{ duration: state === 'speaking' ? 0.9 : state === 'thinking' ? 2.4 : 2.8, repeat: Infinity, ease: 'easeInOut' }}>
            {/* body: a hoodie with a little shading, hood rim and drawstrings */}
            <rect x="43" y="66" width="14" height="20" rx="6" fill="#eaa97f" />
            <rect x="45" y="66" width="6" height="18" rx="3" fill="#f6c39c" opacity="0.7" />
            <path d="M23 116 Q21 85 50 80 Q79 85 77 116 Z" fill="url(#bud-hood)" />
            <path d="M33 83 Q50 95 67 83" fill="none" stroke="#fed7aa" strokeWidth="3" strokeLinecap="round" opacity="0.9" />
            <path d="M45 89 L44 100 M55 89 L56 100" stroke="#fff7ed" strokeWidth="1.4" strokeLinecap="round" />
            <circle cx="44" cy="101" r="1.5" fill="#fff7ed" /><circle cx="56" cy="101" r="1.5" fill="#fff7ed" />
            <path d="M38 108 Q50 111 62 108" fill="none" stroke="#9a3412" strokeWidth="1" opacity="0.35" />
            {/* left arm rests */}
            <path d="M30 92 Q21 103 26 112" fill="none" stroke="url(#bud-sleeve)" strokeWidth="9.5" strokeLinecap="round" />
            <circle cx="26" cy="112" r="5" fill="url(#bud-hand)" />

            {/* typing: a little laptop */}
            {state === 'typing' && (
              <g>
                <path d="M34 102 L70 102 L74 114 L30 114 Z" fill="#475569" />
                <rect x="36" y="104" width="32" height="7.5" rx="1" fill="#e2e8f0" />
                {[0, 1, 2, 3, 4].map((i) => (
                  <motion.rect key={i} x={38 + i * 6} y={106.5} width="4" height="2.2" rx="0.6" fill="#fb923c"
                    animate={still ? undefined : { opacity: [0.2, 1, 0.2] }} transition={{ duration: 0.55, repeat: Infinity, delay: i * 0.12 }} />
                ))}
              </g>
            )}

            {/* head */}
            <motion.g style={{ transformOrigin: '50px 76px' }}
              animate={still ? { rotate: 0 } : { rotate: head }}
              transition={loop ? { duration: state === 'speaking' ? 1.1 : state === 'thinking' ? 2.4 : 5, repeat: Infinity, ease: 'easeInOut' } : { type: 'spring', stiffness: 120, damping: 11 }}>
              {/* back hair */}
              <path d="M19 48 Q16 11 50 10 Q84 11 81 48 Q81 62 76 68 L24 68 Q19 62 19 48 Z" fill="url(#bud-hair)" />
              {/* face */}
              <ellipse cx="50" cy="48" rx="28.5" ry="27.5" fill="url(#bud-skin)" />
              <ellipse cx="50" cy="72" rx="14" ry="3" fill="#e9a87f" opacity="0.35" />
              {/* fringe with a glossy highlight */}
              <path d="M20.5 43 Q22 15 50 13 Q78 15 79.5 43 Q75 30 65 27.5 Q62 35 51 32 Q45 38 36 31.5 Q28 34 20.5 43 Z" fill="url(#bud-hair)" />
              <path d="M30 23 Q41 16.5 57 18" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" opacity="0.28" />
              {/* a bouncy hair curl on top */}
              <motion.path d="M50 13.5 Q45 3 54 1.5 Q59 5 52.5 9" fill="none" stroke="#3a2418" strokeWidth="2.6" strokeLinecap="round"
                style={{ transformOrigin: '50px 13px' }} animate={still ? undefined : { rotate: state === 'speaking' ? [-10, 12, -10] : [-6, 6, -6] }}
                transition={{ duration: state === 'speaking' ? 0.6 : 2.2, repeat: Infinity, ease: 'easeInOut' }} />
              {/* blush */}
              <ellipse cx="31" cy="58.5" rx="6" ry="3.8" fill="url(#bud-blush)" />
              <ellipse cx="69" cy="58.5" rx="6" ry="3.8" fill="url(#bud-blush)" />
              {/* eyebrows */}
              <motion.path fill="none" stroke="#3a2418" strokeWidth="2" strokeLinecap="round" animate={{ d: BROW[state][0] }} transition={{ duration: 0.25 }} />
              <motion.path fill="none" stroke="#3a2418" strokeWidth="2" strokeLinecap="round" animate={{ d: BROW[state][1] }} transition={{ duration: 0.25 }} />
              {/* big glossy eyes */}
              <Eye cx={39} look={LOOK[state]} blink={blink} sad={state === 'error'} />
              <Eye cx={61} look={LOOK[state]} blink={blink} sad={state === 'error'} />
              {/* nose */}
              <ellipse cx="50" cy="57" rx="1.6" ry="1.1" fill="#e39a72" />
              <circle cx="49.4" cy="56.5" r="0.45" fill="#fff" opacity="0.7" />
              {/* mouth */}
              {state === 'speaking' ? (
                <g>
                  <motion.ellipse cx="50" cy="64.5" rx="4.6" fill="#7f1d1d" animate={{ ry: 0.9 + mouthOpen * 3.6 }} transition={{ duration: 0.08 }} />
                  <motion.ellipse cx="50" rx="3" ry="1.3" fill="#fb7185" animate={{ cy: 64.5 + mouthOpen * 2.2, opacity: mouthOpen > 0.3 ? 1 : 0 }} transition={{ duration: 0.08 }} />
                </g>
              ) : state === 'idle' ? (
                <path d="M43.5 62.5 Q50 70 56.5 62.5 Q50 65.2 43.5 62.5 Z" fill="#8f1d2c" stroke="#8f1d2c" strokeWidth="0.8" strokeLinejoin="round" />
              ) : state === 'thinking' ? (
                <ellipse cx="53" cy="64" rx="2" ry="1.6" fill="#8f1d2c" />
              ) : (
                <motion.path fill="none" stroke="#8f1d2c" strokeWidth="2" strokeLinecap="round"
                  animate={{ d: state === 'error' ? 'M44 65 Q47 62.6 50 65 Q53 67.4 56 65' : state === 'listening' ? 'M44.5 62.5 Q50 67.5 55.5 62.5' : 'M45.5 63 Q50 66 54.5 63' }}
                  transition={{ duration: 0.25 }} />
              )}
              {/* assistant headset: band, ear cups and a microphone */}
              <path d="M20 46 Q18 7 50 7 Q82 7 80 46" fill="none" stroke="#334155" strokeWidth="3.4" strokeLinecap="round" />
              <rect x="13" y="39" width="10" height="17" rx="5" fill="url(#bud-cup)" stroke="#9a3412" strokeWidth="0.8" />
              <rect x="77" y="39" width="10" height="17" rx="5" fill="url(#bud-cup)" stroke="#9a3412" strokeWidth="0.8" />
              <path d="M18 55 Q20 70 36 69.5" fill="none" stroke="#334155" strokeWidth="2" strokeLinecap="round" />
              <motion.circle cx="37.5" cy="69.5" r="2.6"
                animate={state === 'listening' && !still ? { fill: ['#ef4444', '#fca5a5', '#ef4444'] } : { fill: '#f97316' }}
                transition={state === 'listening' ? { duration: hearing ? 0.5 : 1.2, repeat: Infinity } : { duration: 0.2 }} />
            </motion.g>

            {/* right arm and hand: to the headset, the chin, the laptop, or explaining */}
            <motion.path fill="none" stroke="url(#bud-sleeve)" strokeWidth="9.5" strokeLinecap="round"
              animate={{ d: arm.d }} transition={{ type: 'spring', stiffness: 90, damping: 13 }} />
            <motion.circle r="5" fill="url(#bud-hand)"
              animate={state === 'speaking' && !still ? { cx: [arm.x, arm.x + 1.5, arm.x], cy: [arm.y, arm.y - 3.5, arm.y] } : { cx: arm.x, cy: arm.y }}
              transition={state === 'speaking' ? { duration: 1.1, repeat: Infinity, ease: 'easeInOut' } : { type: 'spring', stiffness: 90, damping: 13 }} />
          </motion.g>
        </svg>
      </div>
      <motion.span key={state} initial={{ opacity: 0, y: 3 }} animate={{ opacity: 1, y: 0 }} className={`-mt-0.5 max-w-full truncate text-[10px] font-semibold ${tone}`}>
        {label}
      </motion.span>
    </div>
  );
}
