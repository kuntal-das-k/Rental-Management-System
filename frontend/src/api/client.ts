import axios from 'axios';
import { config } from '../config';
import { useAuthStore } from '../store/useAuthStore';

const API_BASE_URL = config.apiUrl;

export const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

api.interceptors.request.use((config) => {
  const token = useAuthStore.getState().token;
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      useAuthStore.getState().logout();
    } else if (error.response?.status === 403 && error.response?.data?.error?.includes('deactivated')) {
      alert(error.response.data.error || 'Your account has been deactivated by an administrator.');
      useAuthStore.getState().logout();
      window.location.href = '/login';
    }
    return Promise.reject(error);
  }
);

export async function downloadInvoice(orderId: string, invoiceId: string) {
  try {
    const response = await api.get(`/orders/${orderId}/invoices/${invoiceId}`, { responseType: 'blob' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(response.data);
    link.download = `invoice-${invoiceId}.pdf`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  } catch {
    alert('Unable to download invoice. Please try again.');
  }
}
