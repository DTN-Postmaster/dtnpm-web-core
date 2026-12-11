/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
    "../../dtnpm-mod-chat/ui/src/**/*.{js,ts,jsx,tsx}",
    "../../dtnpm-mod-files/ui/src/**/*.{js,ts,jsx,tsx}",
    "../../dtnpm-mod-senml/ui/src/**/*.{js,ts,jsx,tsx}",
    "../../dtnpm-mod-rego-routing/ui/src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        ham: {
          50: '#f0fdf4',
          100: '#dcfce7',
          500: '#22c55e',
          600: '#16a34a',
          700: '#15803d',
          800: '#166534',
          900: '#14532d',
        },
      },
    },
  },
  plugins: [],
};
