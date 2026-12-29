import { ErrorResponse, InMemoryWebStorage, UserManager, WebStorageStateStore, type User } from 'oidc-client-ts';
import type { CloudAuth, CloudAuthState, CloudTokenSource } from '../../application/interfaces/cloud-auth';

const issuer = 'https://id.asianpersonn.top';
const clientId = (import.meta.env.VITE_POCKET_ID_CLIENT_ID as string | undefined)?.trim() ?? '';
const callback = 'https://midi.asianpersonn.top/';
const silentCallback = callback + 'silent-check-sso.html';
const resource = 'https://media.asianpersonn.top';
const scope = 'openid media:import';
// Remember only an intent to restore this provider's session, not credentials.
const rememberKey = 'midi.pocket-id-session';
function rememberSession(value: boolean) {
  try { if (value) localStorage.setItem(rememberKey, '1'); else localStorage.removeItem(rememberKey); } catch { /* Storage can be unavailable. */ }
}
function wantsRestore() {
  try { return localStorage.getItem(rememberKey) === '1'; } catch { return false; }
}

export class OidcCloudAuth implements CloudAuth, CloudTokenSource {
  private state: CloudAuthState = { status: clientId && wantsRestore() ? 'remembered' : 'signed-out' };
  private listeners = new Set<() => void>();
  private manager?: UserManager;
  private user?: User;
  private tokenPromise?: Promise<string>;

  snapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private set(state: CloudAuthState) { this.state = state; this.listeners.forEach(listener => listener()); }

  private getManager(): UserManager {
    if (!clientId) throw new Error('Cloud sign-in is not configured for this build.');
    if (location.origin !== new URL(callback).origin) throw new Error('Cloud sign-in is available on midi.asianpersonn.top.');
    return this.manager ??= new UserManager({
      authority: issuer, client_id: clientId, redirect_uri: callback, silent_redirect_uri: silentCallback,
      post_logout_redirect_uri: callback, response_type: 'code', response_mode: 'query', scope, resource,
      disablePKCE: false, automaticSilentRenew: false, monitorSession: false, loadUserInfo: false,
      // Only redirect state/code verifier are stored transiently, never tokens.
      stateStore: new WebStorageStateStore({ store: sessionStorage, prefix: 'midi.pocket-id.tx.' }),
      userStore: new WebStorageStateStore({ store: new InMemoryWebStorage() }),
      requestTimeoutInSeconds: 60, silentRequestTimeoutInSeconds: 60, includeIdTokenInSilentRenew: false,
    });
  }

  private accept(user: User | null): string {
    if (!user?.access_token || user.token_type.toLowerCase() !== 'bearer' ||
      typeof user.expires_at !== 'number' || !Number.isFinite(user.expires_at) ||
      user.expires_at <= Date.now() / 1000 || !user.scopes.includes('media:import')) {
      throw new Error('Cloud sign-in did not return a usable API access token.');
    }
    this.user = user;
    rememberSession(true);
    this.set({ status: 'signed-in' });
    return user.access_token;
  }

  /** Only finish an explicit OIDC redirect; normal page loads never contact the provider. */
  restoreCallback(): void {
    if (location.origin !== new URL(callback).origin) return;
    const query = new URLSearchParams(location.search);
    if (query.has('state') && (query.has('code') || query.has('error'))) {
      const responseUrl = location.href;
      const cleanUrl = new URL(responseUrl);
      for (const name of ['state', 'code', 'error', 'error_description', 'error_uri', 'iss', 'session_state']) cleanUrl.searchParams.delete(name);
      history.replaceState(history.state, '', cleanUrl.href);
      this.set({ status: 'connecting' });
      void Promise.resolve().then(() => this.getManager().signinRedirectCallback(responseUrl))
        .then(user => { this.accept(user); })
        .catch(async () => {
          await this.manager?.removeUser().catch(() => {});
          rememberSession(false);
          this.set({ status: 'signed-out', error: 'Could not complete cloud sign-in. Try again.' });
        });
    }
  }

  async login(): Promise<void> {
    if (this.user && this.state.status === 'signed-in') return;
    try {
      this.set({ status: 'connecting' });
      await this.getManager().clearStaleState();
      await this.getManager().signinRedirect({ nonce: crypto.randomUUID() });
    } catch {
      this.set({ status: wantsRestore() ? 'remembered' : 'signed-out', error: 'Cloud sign-in could not start. Use the published app with an internet connection.' });
    }
  }

  async logout(): Promise<void> {
    if (!this.user && !wantsRestore()) return;
    rememberSession(false);
    this.user = undefined;
    this.set({ status: 'connecting' });
    try {
      const manager = this.getManager();
      // The client_id permits RP-initiated logout from a remembered session
      // even when no ID token is in memory after a reload.
      await manager.signoutRedirect({ extraQueryParams: { client_id: clientId } });
    } catch {
      await this.manager?.removeUser().catch(() => {});
      this.set({ status: 'signed-out', error: 'Signed out locally. The server could not confirm logout.' });
    }
  }

  private validToken(): string | undefined {
    if (this.user && this.state.status === 'signed-in' && (this.user.expires_in ?? 0) > 30) return this.user.access_token;
  }

  private async renew(force: boolean, rejectedToken?: string): Promise<string> {
    if (this.tokenPromise) return this.tokenPromise;
    const valid = this.validToken();
    if (valid && (!force || valid !== rejectedToken)) return valid;
    if (!this.user && !wantsRestore()) throw new Error('Sign in to cloud import first.');
    // Only a real cloud import (or a rejected bearer from that request) can reach this method.
    const hasRefresh = !!this.user?.refresh_token;
    const operation = async () => {
      this.set({ status: 'connecting' });
      try {
        const manager = this.getManager();
        const user = await manager.signinSilent(hasRefresh ? { resource } : { resource, nonce: crypto.randomUUID(), forceIframeAuth: true });
        return this.accept(user);
      } catch (error) {
        this.user = undefined;
        await this.manager?.removeUser().catch(() => {});
        const interactionNeeded = error instanceof ErrorResponse && ['login_required', 'interaction_required', 'consent_required', 'invalid_grant', 'account_selection_required'].includes(error.error);
        if (interactionNeeded) rememberSession(false);
        const message = interactionNeeded ? 'Cloud session expired. Sign in again.' : 'Could not restore cloud sign-in. Try again or sign in explicitly.';
        this.set({ status: wantsRestore() ? 'remembered' : 'signed-out', error: message });
        throw new Error(message);
      }
    };
    this.tokenPromise = operation().finally(() => { this.tokenPromise = undefined; });
    return this.tokenPromise;
  }
  accessToken(): Promise<string> { return this.renew(false); }
  refreshAfterUnauthorized(rejectedToken: string): Promise<string> { return this.renew(true, rejectedToken); }
}
