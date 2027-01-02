const API_BASE = '/api';

class ApiClient {
  constructor() {
    this.token = localStorage.getItem('token');
  }

  setToken(token) {
    this.token = token;
    if (token) {
      localStorage.setItem('token', token);
    } else {
      localStorage.removeItem('token');
    }
  }

  async request(method, path, body = null) {
    const headers = { 'Content-Type': 'application/json' };
    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }

    const opts = { method, headers };
    if (body && method !== 'GET') {
      opts.body = JSON.stringify(body);
    }

    const response = await fetch(`${API_BASE}${path}`, opts);

    // A wrong password is also a 401, but there is no session to expire.
    if (response.status === 401 && path !== '/auth/login') {
      this.setToken(null);
      window.location.href = '/login';
      throw new Error('Session expired');
    }

    // A proxy timeout or restart answers with HTML.
    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw new Error(data.error || `The server did not answer properly (${response.status})`);
    }

    return data;
  }

  get(path) { return this.request('GET', path); }
  post(path, body) { return this.request('POST', path, body); }
  put(path, body) { return this.request('PUT', path, body); }
  delete(path) { return this.request('DELETE', path); }
}

export const api = new ApiClient();
export default api;
