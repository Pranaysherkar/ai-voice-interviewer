import axios from 'axios';

// Configure axios base URL
const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3000';

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

/**
 * Create a new temporary room
 * @returns {Promise<Object>} Room data with roomId and roomUrl
 */
export async function createRoom() {
  try {
    const response = await api.post('/api/rooms/create');
    return response.data;
  } catch (error) {
    console.error('Error creating room:', error);
    throw new Error(error.response?.data?.message || 'Failed to create room');
  }
}

/**
 * Validate if room exists
 * @param {string} roomId - Room ID to validate
 * @returns {Promise<Object>} Room validation result
 */
export async function validateRoom(roomId) {
  try {
    const response = await api.get(`/api/rooms/${roomId}`);
    return response.data;
  } catch (error) {
    if (error.response?.status === 404) {
      return { success: false, exists: false };
    }
    console.error('Error validating room:', error);
    throw new Error(error.response?.data?.message || 'Failed to validate room');
  }
}

export default api;
