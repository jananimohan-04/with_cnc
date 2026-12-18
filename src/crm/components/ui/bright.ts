// Bright tile colours for the CRM dashboards: each KPI box gets its own colour, white text on top.
export const BRIGHT = {
  blue: "bg-gradient-to-br from-blue-500 to-blue-700 shadow-blue-500/25",
  violet: "bg-gradient-to-br from-violet-500 to-purple-700 shadow-violet-500/25",
  amber: "bg-gradient-to-br from-amber-400 to-orange-500 shadow-amber-500/25",
  cyan: "bg-gradient-to-br from-cyan-500 to-sky-600 shadow-cyan-500/25",
  emerald: "bg-gradient-to-br from-emerald-500 to-green-700 shadow-emerald-500/25",
  teal: "bg-gradient-to-br from-teal-500 to-teal-700 shadow-teal-500/25",
  pink: "bg-gradient-to-br from-pink-500 to-rose-600 shadow-pink-500/25",
  orange: "bg-gradient-to-br from-orange-500 to-red-500 shadow-orange-500/25",
  indigo: "bg-gradient-to-br from-indigo-500 to-indigo-700 shadow-indigo-500/25",
  fuchsia: "bg-gradient-to-br from-fuchsia-500 to-pink-600 shadow-fuchsia-500/25",
  lime: "bg-gradient-to-br from-lime-500 to-green-600 shadow-lime-500/25",
  red: "bg-gradient-to-br from-red-500 to-rose-700 shadow-red-500/25",
} as const;
export type BrightColor = keyof typeof BRIGHT;
