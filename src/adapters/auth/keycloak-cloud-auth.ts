import Keycloak from 'keycloak-js';
import type { CloudAuth, CloudAuthState, CloudTokenSource } from '../../application/interfaces/cloud-auth';

const callback = 'https://midi.asianpersonn.top/';
export class KeycloakCloudAuth implements CloudAuth, CloudTokenSource {
  private state: CloudAuthState = { status: 'signed-out' };
  private listeners = new Set<() => void>();
  private initPromise?: Promise<boolean>;
  private refreshPromise?: Promise<string>;
  private client?: Keycloak;

  snapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private set(state: CloudAuthState) { this.state = state; this.listeners.forEach(listener => listener()); }
  private initialize(): Promise<boolean> {
    if (location.origin !== new URL(callback).origin) return Promise.reject(new Error('Cloud sign-in is available on midi.asianpersonn.top.'));
    if (!this.initPromise) {
      this.set({ status: 'connecting' });
      this.client = new Keycloak({ url: 'https://auth.asianpersonn.top', realm: 'personal', clientId: 'midi' });
      this.client.onAuthLogout = () => this.set({ status: 'signed-out' });
      this.initPromise = this.client.init({ pkceMethod: 'S256', flow: 'standard', responseMode: 'query', checkLoginIframe: false, redirectUri: callback, enableLogging: false })
        .then(authenticated => { this.set({ status: authenticated ? 'signed-in' : 'signed-out' }); return authenticated; })
        .catch(() => { this.set({ status: 'signed-out', error: 'Could not complete cloud sign-in. Reload and try again.' }); throw new Error('Cloud sign-in failed.'); });
    }
    return this.initPromise;
  }
  /** Never contact auth for a normal app load, including an offline reload. */
  restoreCallback(): void {
    const query = new URLSearchParams(location.search);
    if (query.has('state') && (query.has('code') || query.has('error'))) void this.initialize().catch(() => {});
  }
  async login(): Promise<void> {
    try {
      await this.initialize();
      if (this.client?.authenticated) return;
      this.set({ status: 'connecting' });
      await this.client!.login({ redirectUri: callback });
    } catch { this.set({ status: 'signed-out', error: 'Cloud sign-in could not start. Use the published app with an internet connection.' }); }
  }
  async logout(): Promise<void> {
    const client = this.client;
    if (!client?.authenticated) return;
    this.set({ status: 'connecting' });
    try { await client.logout({ redirectUri: callback }); }
    catch { client.clearToken(); this.set({ status: 'signed-out', error: 'Signed out locally. The server could not confirm logout.' }); }
  }
  private refresh(minValidity: number): Promise<string> {
    if (!this.client?.authenticated || this.state.status !== 'signed-in') return Promise.reject(new Error('Sign in to cloud import first.'));
    const client = this.client;
    this.refreshPromise ??= client.updateToken(minValidity)
      .then(() => {
        if (!client.token || this.state.status !== 'signed-in') throw new Error('Sign in again.');
        return client.token;
      })
      .catch(() => { client.clearToken(); this.set({ status: 'signed-out', error: 'Cloud session expired. Sign in again.' }); throw new Error('Cloud session expired. Sign in again.'); })
      .finally(() => { this.refreshPromise = undefined; });
    return this.refreshPromise;
  }
  accessToken(): Promise<string> { return this.refresh(30); }
  async refreshAfterUnauthorized(rejectedToken: string): Promise<string> {
    if (this.refreshPromise) await this.refreshPromise;
    if (this.client?.token && this.client.token !== rejectedToken) return this.accessToken();
    return this.refresh(-1);
  }
}
