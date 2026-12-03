import http from './client';

const data = (request) => request.then((response) => response.data);

export const api = {
  auth: {
    login: (credentials) => data(http.post('/auth/login', credentials)),
    register: (patient) => data(http.post('/auth/register', patient)),
    me: () => data(http.get('/auth/me')),
  },
  profile: {
    get: () => data(http.get('/profile')),
    update: (patch) => data(http.put('/profile', patch)),
  },
  vitals: {
    list: (params = {}) => data(http.get('/vitals', { params })),
    latest: () => data(http.get('/vitals/latest')),
    trends: (params = {}) => data(http.get('/vitals/trends', { params })),
    create: (reading) => data(http.post('/vitals', reading)),
    exportCsv: () => http.get('/vitals/export/csv', { responseType: 'blob' }),
  },
  predictions: {
    list: (params = {}) => data(http.get('/predictions', { params })),
    latest: () => data(http.get('/predictions/latest')),
    run: (payload = {}) => data(http.post('/predictions/run', payload)),
    batch: (batchId) => data(http.get(`/predictions/${encodeURIComponent(batchId)}`)),
  },
  reports: {
    list: (params = {}) => data(http.get('/reports', { params })),
    upload: (file) => {
      const form = new FormData();
      form.append('file', file);
      return data(http.post('/reports', form));
    },
    uploadText: (text, fileName = 'pasted-report.txt') => data(http.post('/reports/text', { text, fileName })),
    get: (id) => data(http.get(`/reports/${encodeURIComponent(id)}`)),
    verify: (id, results) => data(http.post(`/reports/${encodeURIComponent(id)}/verify`, { results })),
    cancelReview: (id) => data(http.post(`/reports/${encodeURIComponent(id)}/cancel-review`)),
    trends: () => data(http.get('/reports/trends')),
    download: (id) => http.get(`/reports/${encodeURIComponent(id)}/download`, { responseType: 'blob' }),
    remove: (id) => data(http.delete(`/reports/${encodeURIComponent(id)}`)),
  },
  reminders: {
    list: (params = {}) => data(http.get('/reminders', { params })),
    create: (reminder) => data(http.post('/reminders', reminder)),
    get: (id) => data(http.get(`/reminders/${encodeURIComponent(id)}`)),
    update: (id, patch) => data(http.put(`/reminders/${encodeURIComponent(id)}`, patch)),
    deactivate: (id) => data(http.delete(`/reminders/${encodeURIComponent(id)}`)),
    markDose: (id, dose) => data(http.post(`/reminders/${encodeURIComponent(id)}/doses`, dose)),
  },
  alerts: {
    list: (params = {}) => data(http.get('/alerts', { params })),
    markRead: (id) => data(http.put(`/alerts/${encodeURIComponent(id)}/read`)),
    markAllRead: () => data(http.put('/alerts/read-all')),
  },
  assistant: {
    status: () => data(http.get('/assistant/status')),
    chat: (payload) => data(http.post('/assistant/chat', payload)),
  },
  health: {
    get: () => data(http.get('/health')),
  },
};

export function getApiError(error, fallback = 'Something went wrong. Please try again.') {
  const responseMessage = error?.response?.data?.message;
  if (typeof responseMessage === 'string' && responseMessage.trim()) return responseMessage;
  if (error?.code === 'ERR_NETWORK') return 'The service could not be reached. Check your connection and try again.';
  return error?.message || fallback;
}

export function getFieldErrors(error) {
  const details = error?.response?.data?.details;
  if (!Array.isArray(details)) return {};
  return details.reduce((fields, detail) => {
    if (detail && typeof detail === 'object' && detail.field) {
      fields[detail.field] = detail.message || 'Please review this value.';
    }
    return fields;
  }, {});
}

export default api;
