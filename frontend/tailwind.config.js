/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx,ts,tsx}'],
  theme: {
    extend: {
      colors: {
        paper: '#f8fafc',
        cream: '#f1f5f9',
        ink: '#1e293b',
        muted: '#64748b',
        brand: {
          DEFAULT: '#1e293b',
          hover: '#0f172a',
          soft: 'rgba(30, 41, 59, 0.08)',
        },
        accent: {
          DEFAULT: '#f97316',
          hover: '#ea580c',
          soft: 'rgba(249, 115, 22, 0.12)',
        },
        olive: {
          DEFAULT: '#A8AE8A',
          soft: 'rgba(168, 174, 138, 0.10)',
        },
        blueprint: '#1e293b',
        amber: '#d97706',
        border: 'rgba(30, 41, 59, 0.10)',
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
        brand: ['Poppins', 'system-ui', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'],
      },
      boxShadow: {
        soft: '0 4px 6px -1px rgb(0 0 0 / 0.05), 0 2px 4px -2px rgb(0 0 0 / 0.05)',
        elevated: '0 10px 15px -3px rgb(0 0 0 / 0.08), 0 4px 6px -4px rgb(0 0 0 / 0.06)',
      },
      keyframes: {
        scan: {
          '0%': { top: '0%', opacity: '0' },
          '10%': { opacity: '1' },
          '90%': { opacity: '1' },
          '100%': { top: '100%', opacity: '0' },
        },
      },
      animation: {
        scan: 'scan 1.6s ease-in-out infinite',
      },
    },
  },
  plugins: [],
}
