const express = require('express');
const router = express.Router();
const logger = require('../utils/logger');
const { asyncHandler } = require('../utils/errorHandler');
const roomService = require('../services/roomService');

/**
 * POST /api/rooms/create
 * Create a new temporary room
 */
router.post(
  '/create',
  asyncHandler(async (req, res) => {
    try {
      const roomId = roomService.createRoom();
      const roomUrl = `/room/${roomId}`;
      
      logger.info('Room creation requested', { roomId });
      
      res.status(201).json({
        success: true,
        roomId,
        roomUrl,
        message: 'Room created successfully',
      });
    } catch (error) {
      logger.error('Error creating room:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to create room',
        message: error.message,
      });
    }
  })
);

/**
 * GET /api/rooms/:roomId
 * Validate if room exists and is active
 */
router.get(
  '/:roomId',
  asyncHandler(async (req, res) => {
    const { roomId } = req.params;
    
    try {
      const exists = roomService.isRoomActive(roomId);
      const room = roomService.getRoom(roomId);
      
      if (exists && room) {
        res.json({
          success: true,
          exists: true,
          roomId: room.id,
          createdAt: room.createdAt,
          status: room.status,
        });
      } else {
        res.status(404).json({
          success: false,
          exists: false,
          message: 'Room not found or inactive',
        });
      }
    } catch (error) {
      logger.error('Error validating room:', { roomId, error: error.message });
      res.status(500).json({
        success: false,
        error: 'Failed to validate room',
        message: error.message,
      });
    }
  })
);

/**
 * GET /api/rooms
 * Get all active rooms (for debugging/monitoring)
 */
router.get(
  '/',
  asyncHandler(async (req, res) => {
    try {
      const activeRooms = roomService.getActiveRooms();
      res.json({
        success: true,
        count: activeRooms.length,
        rooms: activeRooms,
      });
    } catch (error) {
      logger.error('Error getting active rooms:', error);
      res.status(500).json({
        success: false,
        error: 'Failed to get active rooms',
        message: error.message,
      });
    }
  })
);

module.exports = router;
