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
          950: '#05070E',
          900: '#0A0F1C',
          850: '#0D1324',
          800: '#111830',
          700: '#1A2340',
          600: '#232E52',
        },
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
        glass: '0 8px 32px rgba(0, 0, 0, 0.35)',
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
