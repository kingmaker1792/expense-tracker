import { inject, Injector, runInInjectionContext } from '@angular/core';
import { Routes } from '@angular/router';
import { authGuard, guestGuard } from './auth.guard';

export const routes: Routes = [
  { path: 'login', canActivate: [guestGuard], loadComponent: () => import('./pages/login/login').then((m) => m.Login) },
  { path: 'dashboard', canActivate: [authGuard], loadComponent: () => import('./pages/dashboard/dashboard').then((m) => m.Dashboard) },
  { path: 'bakery-website', canActivate: [authGuard], loadComponent: () => import('./pages/bakery-website/bakery-website').then((m) => m.BakeryWebsite) },
  { path: 'expenses', canActivate: [authGuard], resolve: { theme: () => { const injector = inject(Injector); return import('./primeng-theme').then(m => runInInjectionContext(injector, () => m.loadPrimeTheme())); } }, loadComponent: () => import('./pages/expenses/expenses').then((m) => m.Expenses) },
  { path: 'trips', canActivate: [authGuard], loadComponent: () => import('./pages/trips/trips').then((m) => m.Trips) },
  { path: 'orders', canActivate: [authGuard], loadComponent: () => import('./pages/orders/orders').then((m) => m.Orders) },
  { path: 'clients', canActivate: [authGuard], loadComponent: () => import('./pages/clients/clients').then((m) => m.Clients) },
  { path: 'festival-messages', canActivate: [authGuard], loadComponent: () => import('./pages/messages/messages').then((m) => m.Messages) },
  { path: 'whatsapp/:section', canActivate: [authGuard], loadComponent: () => import('./pages/whatsapp/whatsapp').then((m) => m.WhatsApp) },
  { path: 'whatsapp', pathMatch: 'full', redirectTo: 'whatsapp/dashboard' },
  { path: 'messages', pathMatch: 'full', redirectTo: 'festival-messages' },
  { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
  { path: '**', redirectTo: 'dashboard' },
];
