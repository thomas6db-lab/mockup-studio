/*
 * Mockup Studio settings. This is the file to edit if you want to make the extension your own.
 * After a change: open chrome://extensions, press the reload arrow on Mockup Studio, then reload your page.
 */
globalThis.MOCKUP_CONFIG = {
  name: 'Mockup Studio',

  // Used for the studio's buttons and for the components you insert.
  accent: '#2563eb',

  // One-click looks. Every key is optional:
  // hue (-180 to 180), sat / con / zoom (100 = normal), gray / sepia (0 to 100), dark (true), font (CSS font list)
  looks: {
    'Dark': { dark: true },
    'Wireframe': { gray: 100, con: 90, font: 'ui-monospace, Menlo, Consolas, monospace' },
    'Pastel': { sat: 60, con: 92 },
    'Vintage': { sepia: 55, con: 95, font: 'Georgia, "Times New Roman", serif' },
    'Vivid': { sat: 170, con: 108 },
    'Comic': { sat: 130, font: '"Comic Sans MS", "Chalkboard SE", cursive' }
  },

  fonts: {
    'Serif': 'Georgia, "Times New Roman", serif',
    'Monospace': 'ui-monospace, Menlo, Consolas, monospace',
    'System': 'system-ui, sans-serif',
    'Comic': '"Comic Sans MS", "Chalkboard SE", cursive'
  },

  // The text each component starts with.
  components: {
    banner: { text: 'New: dark mode is here.', cta: 'Try it' },
    card: { title: 'Card title', body: 'A short description goes here.', cta: 'Learn more' },
    number: { label: 'Total orders', value: '1,248', change: '+18% this month' },
    badge: { text: 'New' },
    toast: { text: 'Your changes have been saved.' },
    dialog: { title: 'Are you sure?', body: 'You can change this later in settings.', ok: 'Continue', cancel: 'Cancel' }
  }
};
