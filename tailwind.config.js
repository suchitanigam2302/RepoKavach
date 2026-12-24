/** A colour that changes with the theme. The values are in src/index.css. */
const themed = (name) => `rgb(var(--${name}) / <alpha-value>)`;

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'monospace'],
      },
      colors: {
        surface: {
          950: themed('surface-950'),
          900: themed('surface-900'),
          850: themed('surface-850'),
          800: themed('surface-800'),
          700: themed('surface-700'),
          600: themed('surface-600'),
        },
        white: themed('white'), // strongest text and faint overlays: dark in the light theme
        pure: '#FFFFFF', // always white, for text on solid colours
        slate: { 200: themed('slate-200'), 300: themed('slate-300'), 400: themed('slate-400'), 600: themed('slate-600') },
        red: { 300: themed('red-300'), 400: themed('red-400') },
        orange: { 400: themed('orange-400') },
        yellow: { 400: themed('yellow-400') },
        emerald: { 300: themed('emerald-300'), 400: themed('emerald-400') },
        blue: { 300: themed('blue-300'), 400: themed('blue-400') },
        cyan: { 400: themed('cyan-400') },
        violet: { 300: themed('violet-300'), 400: themed('violet-400') },
        accent: {
          DEFAULT: '#3B82F6',
          soft: '#60A5FA',
          muted: '#1E3A8A',
        },
        neon: {
          blue: '#22D3EE',
          purple: '#A78BFA',
          green: '#34D399',
          red: '#F87171',
          orange: '#FBBF24',
        },
      },
      boxShadow: {
        glass: 'var(--shadow-glass)',
        'glow-blue': '0 0 24px rgba(59, 130, 246, 0.25)',
        'glow-green': '0 0 24px rgba(52, 211, 153, 0.2)',
        'glow-red': '0 0 24px rgba(248, 113, 113, 0.2)',
      },
      keyframes: {
        shimmer: {
          '0%': { backgroundPosition: '-200% 0' },
          '100%': { backgroundPosition: '200% 0' },
        },
      },
      animation: {
        shimmer: 'shimmer 1.8s linear infinite',
      },
    },
  },
  plugins: [],
};
