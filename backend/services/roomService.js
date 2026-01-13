const logger = require('../utils/logger');

/**
 * Room Service - In-Memory Room Management
 * Manages temporary audio rooms for voice conversations
 */
class RoomService {
  constructor() {
    // In-memory storage: roomId -> room data
    this.rooms = new Map();
    
    // Auto-cleanup inactive rooms after 1 hour
    this.cleanupInterval = setInterval(() => {
      this.cleanupInactiveRooms();
    }, 60000); // Check every minute
    
    logger.info('RoomService initialized');
  }

  /**
   * Create a new temporary room
   * @returns {string} Room ID
   */
  createRoom() {
    const roomId = `temp-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    
    const room = {
      id: roomId,
      createdAt: new Date(),
      status: 'active',
      realtimeService: null,
      clientCount: 0,
    };
    
    this.rooms.set(roomId, room);
    logger.info('Room created', { roomId, createdAt: room.createdAt });
    
    return roomId;
  }

  /**
   * Get room data by ID
   * @param {string} roomId - Room ID
   * @returns {Object|null} Room data or null if not found
   */
  getRoom(roomId) {
    const room = this.rooms.get(roomId);
    if (room && room.status === 'active') {
      return room;
    }
    return null;
  }

  /**
   * Check if room exists and is active
   * @param {string} roomId - Room ID
   * @returns {boolean} True if room exists and is active
   */
  isRoomActive(roomId) {
    const room = this.rooms.get(roomId);
    return room && room.status === 'active';
  }

  /**
   * Set RealtimeService for a room
   * @param {string} roomId - Room ID
   * @param {Object} realtimeService - RealtimeService instance
   */
  setRealtimeService(roomId, realtimeService) {
    const room = this.rooms.get(roomId);
    if (room) {
      room.realtimeService = realtimeService;
      logger.debug('RealtimeService set for room', { roomId });
    }
  }

  /**
   * Get RealtimeService for a room
   * @param {string} roomId - Room ID
   * @returns {Object|null} RealtimeService instance or null
   */
  getRealtimeService(roomId) {
    const room = this.rooms.get(roomId);
    return room ? room.realtimeService : null;
  }

  /**
   * Increment client count for a room
   * @param {string} roomId - Room ID
   */
  incrementClientCount(roomId) {
    const room = this.rooms.get(roomId);
    if (room) {
      room.clientCount++;
      logger.debug('Client count incremented', { roomId, count: room.clientCount });
    }
  }

  /**
   * Decrement client count for a room
   * @param {string} roomId - Room ID
   */
  decrementClientCount(roomId) {
    const room = this.rooms.get(roomId);
    if (room) {
      room.clientCount = Math.max(0, room.clientCount - 1);
      logger.debug('Client count decremented', { roomId, count: room.clientCount });
      
      // If no clients, mark room for cleanup
      if (room.clientCount === 0) {
        room.status = 'inactive';
        logger.info('Room marked as inactive (no clients)', { roomId });
      }
    }
  }

  /**
   * Delete a room and cleanup resources
   * @param {string} roomId - Room ID
   */
  deleteRoom(roomId) {
    const room = this.rooms.get(roomId);
    if (room) {
      // Disconnect RealtimeService if exists
      if (room.realtimeService) {
        try {
          room.realtimeService.disconnect();
          logger.info('RealtimeService disconnected for room', { roomId });
        } catch (error) {
          logger.error('Error disconnecting RealtimeService', { roomId, error: error.message });
        }
      }
      
      this.rooms.delete(roomId);
      logger.info('Room deleted', { roomId });
    }
  }

  /**
   * Cleanup inactive rooms older than 1 hour
   */
  cleanupInactiveRooms() {
    const now = new Date();
    const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);
    
    const roomsToDelete = [];
    
    for (const [roomId, room] of this.rooms.entries()) {
      // Delete inactive rooms or rooms older than 1 hour
      if (room.status === 'inactive' || room.createdAt < oneHourAgo) {
        roomsToDelete.push(roomId);
      }
    }
    
    roomsToDelete.forEach(roomId => {
      this.deleteRoom(roomId);
    });
    
    if (roomsToDelete.length > 0) {
      logger.info('Cleaned up inactive rooms', { count: roomsToDelete.length });
    }
  }

  /**
   * Get all active rooms (for debugging/monitoring)
   * @returns {Array} Array of room IDs
   */
  getActiveRooms() {
    return Array.from(this.rooms.keys()).filter(roomId => {
      const room = this.rooms.get(roomId);
      return room && room.status === 'active';
    });
  }

  /**
   * Shutdown room service and cleanup
   */
  shutdown() {
    clearInterval(this.cleanupInterval);
    
    // Disconnect all RealtimeServices
    for (const [roomId, room] of this.rooms.entries()) {
      if (room.realtimeService) {
        try {
          room.realtimeService.disconnect();
        } catch (error) {
          logger.error('Error disconnecting RealtimeService during shutdown', { roomId, error: error.message });
        }
      }
    }
    
    this.rooms.clear();
    logger.info('RoomService shut down');
  }
}

// Export singleton instance
module.exports = new RoomService();
