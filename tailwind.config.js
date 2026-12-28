/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      // Text a little bigger everywhere (one step over Tailwind's defaults: 12 → 13, 14 → 15, 16 → 17 px).
      // The fixed pixel sizes used in the pages (text-[10px] etc.) are raised to match in index.css.
      fontSize: {
        xs: ['0.8125rem', { lineHeight: '1.125rem' }],
        sm: ['0.9375rem', { lineHeight: '1.375rem' }],
        base: ['1.0625rem', { lineHeight: '1.625rem' }],
      },
      fontFamily: {
        sans: ['"Exo 2"', '"Montserrat"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'monospace'],
        display: ['"Exo 2"', '"Montserrat"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
      colors: {
        // Leads CRM design tokens (same values as src/crm/crm.css). Without these the CRM's panels, menus and dialogs
        // (bg-surface, text-ink, border-line ...) had no colour at all and showed the page behind them.
        surface: { DEFAULT: '#ffffff', 2: '#f1f5f9', hover: '#f8fafc' },
        canvas: '#f8fafc',
        line: { DEFAULT: '#e2e8f0', strong: '#cbd5e1', subtle: '#f1f5f9' },
        ink: { DEFAULT: '#0f172a', 1: '#0f172a', 2: '#475569', 3: '#94a3b8', 4: '#cbd5e1', muted: '#64748b' },
        new: '#64748b',
        contacted: '#0284c7',
        follow_up: '#d97706',
        qualified: '#7c3aed',
        proposal: '#db2777',
        converted: '#059669',
        lost: '#e11d48',
        priority: { low: '#64748b', medium: '#0284c7', high: '#d97706', urgent: '#e11d48' },
        success: '#10b981',
        warning: '#f59e0b',
        danger: '#ef4444',
        info: '#0ea5e9',
        // BI orange, or the colour of the open page's segment in Business Intelligence (src/segments.css)
        brand: {
          50: 'rgb(var(--brand-50, 255 245 236) / <alpha-value>)',
          100: 'rgb(var(--brand-100, 255 232 211) / <alpha-value>)',
          200: 'rgb(var(--brand-200, 255 208 165) / <alpha-value>)',
          300: 'rgb(var(--brand-300, 255 178 109) / <alpha-value>)',
          400: 'rgb(var(--brand-400, 255 138 44) / <alpha-value>)',
          500: 'rgb(var(--brand-500, 255 102 0) / <alpha-value>)',
          600: 'rgb(var(--brand-600, 240 82 0) / <alpha-value>)',
          700: 'rgb(var(--brand-700, 199 59 2) / <alpha-value>)',
          800: 'rgb(var(--brand-800, 158 45 10) / <alpha-value>)',
          900: 'rgb(var(--brand-900, 127 40 11) / <alpha-value>)',
          950: 'rgb(var(--brand-950, 69 17 3) / <alpha-value>)',
        },
        navy: {
          50: '#f4f5f6',
          100: '#e5e7ea',
          200: '#cdd3d8',
          300: '#a7b2bc',
          400: '#7a8a9a',
          500: '#5c6e80',
          600: '#485868',
          700: '#3c4755',
          800: '#333d48',
          900: '#2d333c',
          950: '#293033', // Charcoal Base
        },
        accent: {
          50: '#fafafa',
          100: '#f4f4f5',
          200: '#e4e4e7',
          300: '#d4d4d8',
          400: '#a1a1aa',
          500: '#71717a',
          600: '#52525b',
          700: '#3f3f46',
          800: '#27272a',
          900: '#18181b',
          950: '#09090b',
        },
        background: 'hsl(var(--background))',
        foreground: 'hsl(var(--foreground))',
        border: 'hsl(var(--border))',
        input: 'hsl(var(--input))',
        ring: 'hsl(var(--ring))',
        card: {
          DEFAULT: 'hsl(var(--card))',
          foreground: 'hsl(var(--card-foreground))',
        },
        popover: {
          DEFAULT: 'hsl(var(--popover))',
          foreground: 'hsl(var(--popover-foreground))',
        },
        muted: {
          DEFAULT: 'hsl(var(--muted))',
          foreground: 'hsl(var(--muted-foreground))',
        },
      },
      borderRadius: { card: '0.875rem', input: '0.625rem' },
      boxShadow: {
        premium: '0 4px 6px -1px rgba(0, 0, 0, 0.05), 0 2px 4px -1px rgba(0, 0, 0, 0.03)',
        'premium-hover': '0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04)',
        'glow-orange': '0 0 15px -3px rgba(255, 102, 0, 0.4)',
        card: '0 2px 4px rgba(0,0,0,0.02), 0 1px 2px rgba(0,0,0,0.02)',
        'card-hover': '0 12px 24px -6px rgba(0, 0, 0, 0.08), 0 4px 12px -4px rgba(0, 0, 0, 0.05)',
        pop: '0 20px 25px -5px rgb(15 23 42 / 0.15), 0 8px 10px -6px rgb(15 23 42 / 0.08)',
        dropdown: '0 10px 25px -5px rgb(15 23 42 / 0.12), 0 8px 10px -6px rgb(15 23 42 / 0.06)',
      },
      keyframes: {
        'fade-in': {
          from: { opacity: '0', transform: 'translateY(8px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        'slide-in': {
          from: { opacity: '0', transform: 'translateX(-12px)' },
          to: { opacity: '1', transform: 'translateX(0)' },
        },
        'scale-in': {
          from: { opacity: '0', transform: 'scale(0.97)' },
          to: { opacity: '1', transform: 'scale(1)' },
        },
      },
      animation: {
        'fade-in': 'fade-in 0.4s cubic-bezier(0.16, 1, 0.3, 1)',
        'slide-in': 'slide-in 0.3s cubic-bezier(0.16, 1, 0.3, 1)',
        'scale-in': 'scale-in 0.25s cubic-bezier(0.16, 1, 0.3, 1)',
      },
    },
  },
  plugins: [],
};
