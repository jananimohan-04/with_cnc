/**
 * One bright colour per AI, used in the AI menu and in its own window, so each is easy to tell apart:
 * Teaching violet, Co-worker emerald, Assistant orange, Link AI APIs blue.
 * (Full class names on purpose: Tailwind keeps only the classes it finds written out.)
 */
export const AI_COLORS = {
  teaching: {
    icon: 'bg-gradient-to-br from-violet-500 to-fuchsia-500 text-white shadow-sm shadow-violet-500/30',
    head: 'bg-gradient-to-r from-violet-600 via-purple-500 to-fuchsia-500 text-white',
    soft: 'bg-violet-50', hover: 'hover:bg-violet-50', border: 'border-violet-200', text: 'text-violet-700',
    btn: 'bg-gradient-to-r from-violet-600 to-fuchsia-500 text-white hover:from-violet-700 hover:to-fuchsia-600',
    bar: 'bg-gradient-to-r from-violet-500 to-fuchsia-500',
  },
  coworker: {
    icon: 'bg-gradient-to-br from-emerald-500 to-teal-500 text-white shadow-sm shadow-emerald-500/30',
    head: 'bg-gradient-to-r from-emerald-600 via-emerald-500 to-teal-500 text-white',
    soft: 'bg-emerald-50', hover: 'hover:bg-emerald-50', border: 'border-emerald-200', text: 'text-emerald-700',
    btn: 'bg-gradient-to-r from-emerald-600 to-teal-500 text-white hover:from-emerald-700 hover:to-teal-600',
    bar: 'bg-gradient-to-r from-emerald-500 to-teal-500',
  },
  adviser: {
    icon: 'bg-gradient-to-br from-orange-500 to-amber-400 text-white shadow-sm shadow-orange-500/30',
    head: 'bg-gradient-to-r from-orange-500 via-orange-400 to-amber-400 text-white',
    soft: 'bg-orange-50', hover: 'hover:bg-orange-50', border: 'border-orange-200', text: 'text-orange-700',
    btn: 'bg-gradient-to-r from-orange-500 to-amber-500 text-white hover:from-orange-600 hover:to-amber-600',
    bar: 'bg-gradient-to-r from-orange-500 to-amber-400',
  },
  link: {
    icon: 'bg-gradient-to-br from-sky-500 to-blue-600 text-white shadow-sm shadow-sky-500/30',
    head: 'bg-gradient-to-r from-sky-500 via-blue-500 to-indigo-500 text-white',
    soft: 'bg-sky-50', hover: 'hover:bg-sky-50', border: 'border-sky-200', text: 'text-sky-700',
    btn: 'bg-gradient-to-r from-sky-500 to-blue-600 text-white hover:from-sky-600 hover:to-blue-700',
    bar: 'bg-gradient-to-r from-sky-500 to-blue-600',
  },
} as const;
