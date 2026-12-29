export interface CloudAuthState {
  status: 'signed-out' | 'remembered' | 'connecting' | 'signed-in';
  error?: string;
}
export interface CloudAuth {
  snapshot(): CloudAuthState;
  subscribe(listener: () => void): () => void;
  login(): Promise<void>;
  logout(): Promise<void>;
}
export interface CloudTokenSource {
  accessToken(): Promise<string>;
  refreshAfterUnauthorized(rejectedToken: string): Promise<string>;
}
