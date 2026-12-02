import axios from 'axios';

/**
 * All browser requests remain same-origin. The CRA development proxy forwards
 * /api and /socket.io to the existing Express service; no browser code calls
 * localhost or a separately invented API host.
 */
export const http = axios.create({
  baseURL: '/api',
  timeout: 45000,
  headers: { Accept: 'application/json' },
});

http.interceptors.request.use((config) => {
  const token = window.localStorage.getItem('vitalsense.token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

http.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error.response?.status;
    const requestUrl = String(error.config?.url || '');
    const isPublicAuthRequest = /\/auth\/(?:login|register)$/.test(requestUrl);
    if (status === 401 && !isPublicAuthRequest && window.localStorage.getItem('vitalsense.token')) {
      window.dispatchEvent(new Event('vitalsense:unauthorized'));
    }
    error.userMessage = error.response?.data?.message || error.message || 'The request could not be completed.';
    return Promise.reject(error);
  }
);

export default http;
