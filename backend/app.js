const express = require('express');
const cors = require('cors');
require('dotenv').config();

const logger = require('./utils/logger');
const { errorHandler, notFoundHandler } = require('./utils/errorHandler');
const apiRoutes = require('./routes/api');
const voiceRoutes = require('./routes/voice');
const roomRoutes = require('./routes/rooms');

// Initialize Express app
const app = express();

// Middleware
app.use(cors());

// Standard JSON parsing for all routes
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Request logging middleware
app.use((req, res, next) => {
  logger.info(`${req.method} ${req.path}`, {
    ip: req.ip,
    userAgent: req.get('user-agent'),
    path: req.path,
  });
  next();
});

// Health check (before routes)
app.get('/health', (req, res) => {
  res.status(200).json({
    success: true,
    message: 'Server is running',
    timestamp: new Date().toISOString(),
  });
});

// API routes
app.use('/api', apiRoutes);

// Voice routes
app.use('/api/voice', voiceRoutes);

// Room routes
app.use('/api/rooms', roomRoutes);

// 404 handler
app.use(notFoundHandler);

// Global error handler (must be last)
app.use(errorHandler);

module.exports = app;

