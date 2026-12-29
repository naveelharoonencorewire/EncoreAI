import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.idea4industry.nudge',
  appName: 'Nudge',
  webDir: 'dist-mobile',
  server: { hostname: 'localhost', iosScheme: 'capacitor', androidScheme: 'https' },
  ios: { contentInset: 'never' },
  plugins: {
    Keyboard: { resize: 'native', resizeOnFullScreen: true },
  },
};

export default config;
