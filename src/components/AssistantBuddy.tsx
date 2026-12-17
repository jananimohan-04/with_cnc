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

// The right arm (from the shoulder) and the hand, for each state.
const ARM: Record<BuddyState, { d: string; x: number; y: number }> = {
  idle: { d: 'M57 69 Q65 79 62 89', x: 62, y: 89 },
  listening: { d: 'M57 69 Q73 60 65 45', x: 65, y: 45 },     // hand cupped at the ear
  thinking: { d: 'M57 69 Q56 66 46 59', x: 46, y: 59 },      // hand at the chin
  speaking: { d: 'M57 69 Q72 72 70 61', x: 70, y: 61 },      // an open, explaining hand
  typing: { d: 'M57 69 Q62 80 53 82', x: 53, y: 82 },        // on the little laptop
  error: { d: 'M57 69 Q75 55 60 27', x: 60, y: 27 },         // scratching the head
};
const HEAD: Record<BuddyState, number | number[]> = {
  idle: [-2, 2, -2], listening: 9, thinking: [-7, -9, -7], speaking: [0, -3, 2, 0], typing: 3, error: -6,
};
const EYES: Record<BuddyState, { x: number; y: number }> = {
  idle: { x: 0, y: 0 }, listening: { x: 1.6, y: 0 }, thinking: { x: -1.2, y: -1.6 }, speaking: { x: 0, y: 0 }, typing: { x: 0, y: 1.6 }, error: { x: 0, y: 0.6 },
};

/**
 * A small, friendly animated character that sits beside the microphone. It is drawn in SVG and moved with
 * framer-motion (no 3D engine), and it follows the assistant's real state: it blinks and breathes when idle,
 * cups its ear while the microphone listens (sound waves grow when a voice is heard), puts a hand to its chin
 * while thinking, moves its mouth with the spoken words, looks down at a laptop while you type, and scratches
 * its head when something went wrong.
 */
export function AssistantBuddy({ state, hearing = false, lang = 'en', size = 64 }: { state: BuddyState; hearing?: boolean; lang?: 'en' | 'ta'; size?: number }) {
  const still = useReducedMotion();
  const [blink, setBlink] = useState(false);
  const [mouthOpen, setMouthOpen] = useState(false);
  const lastWordRef = useRef(0);

  // natural blinking: every 2.5 - 6 s, sometimes twice
  useEffect(() => {
    if (still) return;
    let t = 0;
    const next = () => {
      t = window.setTimeout(() => {
        setBlink(true);
        window.setTimeout(() => setBlink(false), 130);
        if (Math.random() < 0.2) window.setTimeout(() => { setBlink(true); window.setTimeout(() => setBlink(false), 120); }, 280);
        next();
      }, 2500 + Math.random() * 3500);
    };
    next();
    return () => window.clearTimeout(t);
  }, [still]);

  // the mouth follows the spoken words when the voice reports them; otherwise it moves in a talking rhythm
  useEffect(() => {
    if (state !== 'speaking') { setMouthOpen(false); return; }
    const onWord = () => { lastWordRef.current = Date.now(); setMouthOpen(true); window.setTimeout(() => setMouthOpen(false), 140); };
    window.addEventListener(MOUTH_EVENT, onWord);
    const beat = window.setInterval(() => {
      if (Date.now() - lastWordRef.current < 700) return;   // real words are driving it
      setMouthOpen((o) => !o);
    }, 170);
    return () => { window.removeEventListener(MOUTH_EVENT, onWord); window.clearInterval(beat); };
  }, [state]);

  const arm = ARM[state];
  const eye = EYES[state];
  const head = HEAD[state];
  const loop = Array.isArray(head);
  const label = LABEL[state][lang];
  const tip = TIP[state][lang];
  const tone = state === 'error' ? 'text-rose-600' : state === 'listening' ? 'text-red-600' : state === 'idle' ? 'text-slate-400' : 'text-orange-600';

  return (
    <div className="relative flex shrink-0 flex-col items-center select-none" style={{ width: size + 12 }} title={tip} aria-label={tip} role="img">
      <div className="relative" style={{ width: size, height: size * 1.2 }}>
        {/* listening: sound waves at the ear, bigger while a voice is really heard */}
        {state === 'listening' && !still && (
          <span className="pointer-events-none absolute" style={{ left: size * 0.8, top: size * 0.42 }}>
            {[0, 1, 2].map((k) => (
              <motion.span key={k} className="absolute block rounded-full border-2 border-red-400"
                style={{ width: 10 + k * 7, height: 10 + k * 7, left: k * 2, top: -k * 3.5 }}
                animate={{ opacity: hearing ? [0.9, 0] : [0.45, 0], scale: hearing ? [0.6, 1.35] : [0.7, 1.1] }}
                transition={{ duration: hearing ? 0.9 : 1.6, repeat: Infinity, delay: k * 0.22, ease: 'easeOut' }} />
            ))}
          </span>
        )}
        {/* thinking: dots floating up in a little thought bubble */}
        {state === 'thinking' && (
          <span className="pointer-events-none absolute -right-3 -top-1 flex items-center gap-0.5 rounded-full bg-white px-1.5 py-1 shadow-md ring-1 ring-orange-100">
            {[0, 1, 2].map((k) => (
              <motion.span key={k} className="block h-1.5 w-1.5 rounded-full bg-orange-400"
                animate={still ? undefined : { y: [0, -3, 0], opacity: [0.4, 1, 0.4] }} transition={{ duration: 0.9, repeat: Infinity, delay: k * 0.15 }} />
            ))}
          </span>
        )}
        {/* speaking: a few sound bars next to the mouth */}
        {state === 'speaking' && !still && (
          <span className="pointer-events-none absolute -right-2 top-[38%] flex items-end gap-[2px]">
            {[0, 1, 2].map((k) => (
              <motion.span key={k} className="block w-[3px] rounded-full bg-orange-400"
                animate={{ height: [3, 10 - k * 2, 4, 8 - k, 3] }} transition={{ duration: 0.8, repeat: Infinity, delay: k * 0.12 }} />
            ))}
          </span>
        )}
        <svg viewBox="0 0 80 96" width={size} height={size * 1.2} className="overflow-visible drop-shadow-sm">
          <defs>
            <radialGradient id="bud-skin" cx="40%" cy="35%" r="70%">
              <stop offset="0%" stopColor="#fff1e3" /><stop offset="70%" stopColor="#f9cfa6" /><stop offset="100%" stopColor="#eab68a" />
            </radialGradient>
            <linearGradient id="bud-hood" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#fb923c" /><stop offset="100%" stopColor="#ea580c" />
            </linearGradient>
            <linearGradient id="bud-hair" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#4b3426" /><stop offset="100%" stopColor="#2b1d15" />
            </linearGradient>
          </defs>
          {/* floor shadow */}
          <ellipse cx="40" cy="93" rx="21" ry="2.8" fill="#0f172a" opacity="0.12" />

          {/* body, breathing */}
          <motion.g style={{ transformOrigin: '40px 92px' }} animate={still ? undefined : { scaleY: [1, 1.025, 1] }} transition={{ duration: 3.2, repeat: Infinity, ease: 'easeInOut' }}>
            <path d="M15 92 Q15 64 40 61 Q65 64 65 92 Z" fill="url(#bud-hood)" />
            <path d="M33 62 L40 71 L47 62" fill="none" stroke="#fed7aa" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="40" cy="80" r="2.2" fill="#fff7ed" opacity="0.85" />
            {/* left arm rests */}
            <path d="M23 69 Q15 79 19 89" fill="none" stroke="#c2410c" strokeWidth="7" strokeLinecap="round" />
            <circle cx="19" cy="89" r="4" fill="url(#bud-skin)" />
          </motion.g>

          {/* typing: a little laptop */}
          {state === 'typing' && (
            <g>
              <rect x="30" y="78" width="30" height="12" rx="2" fill="#334155" />
              <rect x="32" y="80" width="26" height="8" rx="1" fill="#e2e8f0" />
              {[0, 1, 2, 3].map((k) => (
                <motion.rect key={k} x={34 + k * 6} y={83} width="3.5" height="2" rx="0.6" fill="#fb923c"
                  animate={still ? undefined : { opacity: [0.2, 1, 0.2] }} transition={{ duration: 0.6, repeat: Infinity, delay: k * 0.15 }} />
              ))}
            </g>
          )}

          {/* head */}
          <motion.g style={{ transformOrigin: '40px 58px' }}
            animate={still ? { rotate: 0 } : { rotate: head, y: state === 'typing' ? 1.5 : 0 }}
            transition={loop ? { duration: state === 'speaking' ? 1.1 : state === 'thinking' ? 2.4 : 5, repeat: Infinity, ease: 'easeInOut' } : { type: 'spring', stiffness: 120, damping: 12 }}>
            <rect x="36" y="54" width="8" height="8" rx="3" fill="#eab68a" />
            <circle cx="20.5" cy="40" r="4" fill="#f3c39a" />
            <circle cx="59.5" cy="40" r="4" fill="#f3c39a" />
            <circle cx="40" cy="38" r="20" fill="url(#bud-skin)" />
            <path d="M19.5 37 Q18 15 40 15 Q62 15 60.5 37 Q57 25 45 24 Q42 28 34 27 Q25 28 19.5 37 Z" fill="url(#bud-hair)" />
            {/* cheeks */}
            <circle cx="28.5" cy="46" r="3.2" fill="#fb7185" opacity="0.28" />
            <circle cx="51.5" cy="46" r="3.2" fill="#fb7185" opacity="0.28" />
            {/* eyebrows */}
            <motion.path fill="none" stroke="#3b2a20" strokeWidth="1.6" strokeLinecap="round"
              animate={{ d: state === 'thinking' ? 'M29 31.5 Q33 29.5 36.5 31' : state === 'error' ? 'M29.5 33 Q33 32.6 36 31' : state === 'listening' ? 'M29 32 Q33 30.6 36.5 32' : 'M29 33 Q33 31.4 36.5 33' }} />
            <motion.path fill="none" stroke="#3b2a20" strokeWidth="1.6" strokeLinecap="round"
              animate={{ d: state === 'thinking' ? 'M43.5 32.4 Q47 32 51 33' : state === 'error' ? 'M44 31 Q47 32.6 50.5 33' : state === 'listening' ? 'M43.5 32 Q47 30.6 51 32' : 'M43.5 33 Q47 31.4 51 33' }} />
            {/* eyes: look around with the state, and blink */}
            <motion.g animate={{ x: eye.x, y: eye.y }} transition={{ type: 'spring', stiffness: 140, damping: 14 }}>
              {[33, 47].map((cx) => (
                <motion.g key={cx} style={{ transformOrigin: `${cx}px 39.5px` }} animate={{ scaleY: blink ? 0.12 : state === 'error' ? 0.85 : 1 }} transition={{ duration: 0.08 }}>
                  <ellipse cx={cx} cy="39.5" rx="2.7" ry="3.3" fill="#1f2937" />
                  <circle cx={cx + 0.9} cy="38.4" r="0.9" fill="#fff" />
                </motion.g>
              ))}
            </motion.g>
            {/* mouth */}
            {state === 'speaking' ? (
              <motion.ellipse cx="40" cy="48.6" rx="3.4" fill="#9f1239"
                animate={{ ry: mouthOpen ? 2.9 : 0.9 }} transition={{ duration: 0.09 }} />
            ) : (
              <motion.path fill="none" stroke="#9f1239" strokeWidth="1.7" strokeLinecap="round"
                animate={{ d: state === 'thinking' ? 'M37.5 49 Q40 48.2 42.5 49.4' : state === 'error' ? 'M35.5 50 Q37.8 48.4 40 50 Q42.2 51.6 44.5 50' : state === 'listening' ? 'M36 47.8 Q40 50.6 44 47.8' : state === 'typing' ? 'M37 48.2 Q40 50 43 48.2' : 'M35 47.6 Q40 52 45 47.6' }}
                transition={{ duration: 0.25 }} />
            )}
          </motion.g>

          {/* right arm and hand: moves to the ear, the chin, the laptop, or explains */}
          <motion.path fill="none" stroke="#c2410c" strokeWidth="7" strokeLinecap="round"
            animate={{ d: arm.d }} transition={{ type: 'spring', stiffness: 90, damping: 13 }} />
          <motion.circle r="4.2" fill="url(#bud-skin)" stroke="#eab68a" strokeWidth="0.6"
            animate={state === 'speaking' && !still ? { cx: arm.x, cy: [arm.y, arm.y - 3, arm.y] } : { cx: arm.x, cy: arm.y }}
            transition={state === 'speaking' ? { duration: 1.2, repeat: Infinity, ease: 'easeInOut' } : { type: 'spring', stiffness: 90, damping: 13 }} />
        </svg>
      </div>
      <motion.span key={state} initial={{ opacity: 0, y: 3 }} animate={{ opacity: 1, y: 0 }} className={`-mt-0.5 max-w-full truncate text-[10px] font-semibold ${tone}`}>
        {label}
      </motion.span>
    </div>
  );
}
