import Keycloak from 'keycloak-js';
import type { CloudAuth, CloudAuthState, CloudTokenSource } from '../../application/interfaces/cloud-auth';

const callback = 'https://midi.asianpersonn.top/';
const silentCallback = callback + 'silent-check-sso.html';
// Only remember intent to restore a login, never bearer or refresh tokens.
const rememberKey = 'midi.cloud-session';
function rememberSession(value: boolean) {
  try { if (value) localStorage.setItem(rememberKey, '1'); else localStorage.removeItem(rememberKey); } catch { /* Storage can be unavailable. */ }
}
function wantsRestore() {
  try { return localStorage.getItem(rememberKey) === '1'; } catch { return false; }
}
export class KeycloakCloudAuth implements CloudAuth, CloudTokenSource {
  private state: CloudAuthState = { status: wantsRestore() ? 'remembered' : 'signed-out' };
  private listeners = new Set<() => void>();
  private initPromise?: Promise<boolean>;
  private refreshPromise?: Promise<string>;
  private client?: Keycloak;

  snapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private set(state: CloudAuthState) { this.state = state; this.listeners.forEach(listener => listener()); }
  private initialize(restore = false): Promise<boolean> {
    if (location.origin !== new URL(callback).origin) return Promise.reject(new Error('Cloud sign-in is available on midi.asianpersonn.top.'));
    if (!this.initPromise) {
      this.set({ status: 'connecting' });
      const client = new Keycloak({ url: 'https://auth.asianpersonn.top', realm: 'personal', clientId: 'midi' });
      this.client = client;
      client.onAuthLogout = () => { if (this.client === client) { rememberSession(false); this.set({ status: 'signed-out' }); } };
      const init = client.init({
        pkceMethod: 'S256', flow: 'standard', responseMode: 'query', checkLoginIframe: false,
        redirectUri: callback, enableLogging: false,
        ...(restore ? { onLoad: 'check-sso' as const, silentCheckSsoRedirectUri: silentCallback, silentCheckSsoFallback: false, messageReceiveTimeout: 45000 } : {}),
      });
      // Network outages or a blocked hidden frame must not trap the UI in connecting.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const bounded = restore ? Promise.race([init, new Promise<boolean>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Session check timed out')), 60000);
      })]) : init;
      this.initPromise = bounded.then(authenticated => {
        if (authenticated) rememberSession(true);
        else if (restore) rememberSession(false);
        this.set({ status: authenticated ? 'signed-in' : 'signed-out' });
        return authenticated;
      }).catch(() => {
        // Leave the non-secret hint intact on network failure. A manual login
        // can retry with a fresh adapter rather than a rejected init promise.
        this.initPromise = undefined;
        this.client = undefined;
        if (restore) document.querySelectorAll('iframe[title="keycloak-silent-check-sso"], iframe[title="keycloak-3p-check-iframe"]').forEach(frame => frame.remove());
        this.set({ status: restore && wantsRestore() ? 'remembered' : 'signed-out', error: restore ? 'Could not restore cloud sign-in. Try again when online.' : 'Could not complete cloud sign-in. Try again.' });
        throw new Error('Cloud sign-in failed.');
      }).finally(() => { if (timer !== undefined) clearTimeout(timer); });
    }
    return this.initPromise;
  }
  /** Only finish an explicit OIDC redirect; ordinary app loads never contact auth. */
  restoreCallback(): void {
    if (location.origin !== new URL(callback).origin) return;
    const query = new URLSearchParams(location.search);
    if (query.has('state') && (query.has('code') || query.has('error'))) {
      void this.initialize().catch(() => {});
      return;
    }
  }
  async login(): Promise<void> {
    try {
      await this.initialize();
      if (this.client?.authenticated) return;
      this.set({ status: 'connecting' });
      await this.client!.login({ redirectUri: callback });
    } catch { this.set({ status: wantsRestore() ? 'remembered' : 'signed-out', error: 'Cloud sign-in could not start. Use the published app with an internet connection.' }); }
  }
  async logout(): Promise<void> {
    if (!this.client?.authenticated && !wantsRestore()) return;
    rememberSession(false);
    this.set({ status: 'connecting' });
    try {
      await this.initialize();
      this.set({ status: 'connecting' });
      await this.client!.logout({ redirectUri: callback });
    }
    catch { this.client?.clearToken(); this.set({ status: 'signed-out', error: 'Signed out locally. The server could not confirm logout.' }); }
  }
  private refresh(minValidity: number): Promise<string> {
    if (!this.client?.authenticated || this.state.status !== 'signed-in') return Promise.reject(new Error('Sign in to cloud import first.'));
    const client = this.client;
    this.refreshPromise ??= client.updateToken(minValidity)
      .then(() => {
        if (!client.token || this.state.status !== 'signed-in') throw new Error('Sign in again.');
        return client.token;
      })
      .catch(() => { rememberSession(false); client.clearToken(); this.set({ status: 'signed-out', error: 'Cloud session expired. Sign in again.' }); throw new Error('Cloud session expired. Sign in again.'); })
      .finally(() => { this.refreshPromise = undefined; });
    return this.refreshPromise;
  }
  async accessToken(): Promise<string> {
    // Invoked only by an explicit cloud import. Do not wake Keycloak on a
    // reload, entering Chop, direct/local import, or an online event.
    if (!this.client?.authenticated && wantsRestore()) await this.initialize(true);
    return this.refresh(30);
  }
  async refreshAfterUnauthorized(rejectedToken: string): Promise<string> {
    if (this.refreshPromise) await this.refreshPromise;
    if (this.client?.token && this.client.token !== rejectedToken) return this.accessToken();
    return this.refresh(-1);
  }
}
