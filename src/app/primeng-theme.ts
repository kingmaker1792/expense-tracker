import { inject } from '@angular/core';
import { PrimeNG } from 'primeng/config';

let themeReady = false;

export async function loadPrimeTheme(): Promise<boolean> {
  if (themeReady) return true;
  const primeNG = inject(PrimeNG);
  const [{ definePreset }, { default: Aura }] = await Promise.all([
    import('@primeuix/themes'),
    import('@primeuix/themes/aura')
  ]);
  const preset = definePreset(Aura, {
    semantic: { primary: { 50: '#f8f1fa', 100: '#f0e5f7', 200: '#e1ccea', 300: '#cba7dc', 400: '#af80c7', 500: '#9266b3', 600: '#7553a6', 700: '#63428f', 800: '#513675', 900: '#422e60', 950: '#2d203f' } }
  });
  primeNG.setConfig({ theme: { preset, options: { darkModeSelector: 'none' } } });
  themeReady = true;
  return true;
}
