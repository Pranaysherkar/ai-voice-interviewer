const logger = require('../utils/logger');
const { graphClient } = require('../config/graph');

/**
 * Microsoft Graph API Service
 * Handles Teams meeting creation and management
 */
class GraphService {
  /**
   * Get user object ID from email address
   * @param {string} email - User's email address
   * @returns {Promise<string>} User's object ID
   */
  async getUserObjectId(email) {
    if (!graphClient) {
      throw new Error('Microsoft Graph client not initialized');
    }

    try {
      const user = await graphClient.api(`/users/${email}`).select('id').get();
      return user.id;
    } catch (error) {
      logger.error(`Failed to get user object ID for ${email}:`, error.message);
      throw new Error(`User not found: ${email}. Please verify the email exists in Azure AD.`);
    }
  }

  /**
   * Create a Teams online meeting
   * @param {Object} meetingData - Meeting details
   * @param {string} meetingData.subject - Meeting subject
   * @param {Date} meetingData.startDateTime - Meeting start time (ISO string)
   * @param {Date} meetingData.endDateTime - Meeting end time (ISO string)
   * @param {Array<string>} meetingData.attendees - Array of attendee email addresses
   * @param {string} meetingData.userId - User ID (email or object ID, required for application permissions)
   * @returns {Promise<Object>} Teams meeting details with join link
   */
  async createOnlineMeeting(meetingData) {
    if (!graphClient) {
      throw new Error('Microsoft Graph client not initialized');
    }

    try {
      logger.info('Creating Teams online meeting', meetingData);

      // Get user object ID if email is provided
      let userId = meetingData.userId || 'me';
      
      // If userId looks like an email, get the object ID
      if (userId !== 'me' && userId.includes('@')) {
        try {
          logger.info(`Resolving user object ID for email: ${userId}`);
          userId = await this.getUserObjectId(userId);
          logger.info(`Resolved to object ID: ${userId}`);
        } catch (error) {
          logger.error('Failed to resolve user:', error.message);
          throw error;
        }
      }

      const meeting = {
        subject: meetingData.subject || 'AI Interview',
        startDateTime: meetingData.startDateTime,
        endDateTime: meetingData.endDateTime,
        participants: {
          attendees: meetingData.attendees?.map(email => ({
            upn: email,
            role: 'attendee',
          })) || [],
        },
      };

      // For application permissions, use /users/{userId}/onlineMeetings
      // For delegated permissions, use /me/onlineMeetings
      const endpoint = userId === 'me' 
        ? '/me/onlineMeetings' 
        : `/users/${userId}/onlineMeetings`;

      logger.info(`Using endpoint: ${endpoint}`);
      const result = await graphClient.api(endpoint).post(meeting);

      logger.info('Teams meeting created successfully', {
        meetingId: result.id,
        joinUrl: result.joinWebUrl,
      });

      return {
        meetingId: result.id,
        joinUrl: result.joinWebUrl,
        joinUrlExpirationDateTime: result.joinWebUrlExpirationDateTime,
        subject: result.subject,
        startDateTime: result.startDateTime,
        endDateTime: result.endDateTime,
      };
    } catch (error) {
      logger.error('Failed to create Teams meeting:', error);
      throw error;
    }
  }

  /**
   * Get meeting details by ID
   * @param {string} meetingId - Meeting ID
   * @returns {Promise<Object>} Meeting details
   */
  async getMeeting(meetingId) {
    if (!graphClient) {
      throw new Error('Microsoft Graph client not initialized');
    }

    try {
      const meeting = await graphClient.api(`/me/onlineMeetings/${meetingId}`).get();
      return meeting;
    } catch (error) {
      logger.error('Failed to get Teams meeting:', error);
      throw error;
    }
  }

  /**
   * Delete a Teams meeting
   * @param {string} meetingId - Meeting ID
   * @returns {Promise<void>}
   */
  async deleteMeeting(meetingId) {
    if (!graphClient) {
      throw new Error('Microsoft Graph client not initialized');
    }

    try {
      await graphClient.api(`/me/onlineMeetings/${meetingId}`).delete();
      logger.info('Teams meeting deleted successfully', { meetingId });
    } catch (error) {
      logger.error('Failed to delete Teams meeting:', error);
      throw error;
    }
  }

  /**
   * Join a Teams call as a bot
   * @param {string} joinUrl - Teams meeting join URL
   * @param {Object} botConfig - Bot configuration
   * @param {string} botConfig.botId - Bot application ID
   * @param {string} botConfig.botName - Bot display name
   * @param {string} botConfig.callbackUrl - Webhook URL for call events
   * @returns {Promise<Object>} Call information
   */
  async joinCall(joinUrl, botConfig) {
    // #region agent log
    fetch('http://127.0.0.1:7243/ingest/0a6c4048-1168-4714-a7b6-55bf15a73931',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({location:'graphService.js:148',message:'joinCall ENTRY',data:{joinUrl,botId:botConfig.botId,hasCallbackUrl:!!botConfig.callbackUrl},timestamp:Date.now(),sessionId:'debug-session',runId:'run1',hypothesisId:'A'})}).catch(()=>{});
    // #endregion
    if (!graphClient) {
      throw new Error('Microsoft Graph client not initialized');
    }

    try {
      logger.info('Joining Teams call', { joinUrl, botName: botConfig.botName });

      // Extract meeting information from join URL
      const meetingInfo = this.extractMeetingInfoFromUrl(joinUrl);
      // #region agent log
      fetch('http://127.0.0.1:7243/ingest/0a6c4048-1168-4714-a7b6-55bf15a73931',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({location:'graphService.js:157',message:'meetingInfo extracted',data:{threadId:meetingInfo.threadId,messageId:meetingInfo.messageId,tenantId:meetingInfo.tenantId},timestamp:Date.now(),sessionId:'debug-session',runId:'run1',hypothesisId:'B'})}).catch(()=>{});
      // #endregion
      
      // Create call request according to Microsoft Graph API documentation
      // Reference: https://learn.microsoft.com/en-us/graph/api/application-post-calls
      const callRequest = {
        '@odata.type': '#microsoft.graph.call',
        callbackUri: botConfig.callbackUrl,
        source: {
          '@odata.type': '#microsoft.graph.participantInfo',
          identity: {
            '@odata.type': '#microsoft.graph.identitySet',
            applicationInstance: {
              '@odata.type': '#microsoft.graph.identity',
              displayName: botConfig.botName,
              id: botConfig.botId,
            },
          },
          countryCode: null,
          endpointType: null,
          region: null,
          languageId: null,
        },
        direction: 'outgoing',
        subject: botConfig.botName,
        // Request audio and video modalities for speech-to-speech conversation
        requestedModalities: ['audio', 'video'],
        callOptions: {
          '@odata.type': '#microsoft.graph.outgoingCallOptions',
          isContentSharingNotificationEnabled: false,
          // Enable delta roster for better participant tracking
          isDeltaRosterEnabled: true,
        },
        mediaConfig: {
          '@odata.type': '#microsoft.graph.serviceHostedMediaConfig',
        },
        chatInfo: {
          '@odata.type': '#microsoft.graph.chatInfo',
          threadId: meetingInfo.threadId,
          messageId: meetingInfo.messageId || '0',
        },
        // Use joinMeetingIdMeetingInfo for joining existing meetings
        // NOT organizerMeetingInfo (bot is joining, not organizing)
        meetingInfo: {
          '@odata.type': '#microsoft.graph.joinMeetingIdMeetingInfo',
          joinMeetingId: meetingInfo.threadId,
        },
        tenantId: meetingInfo.tenantId || process.env.MICROSOFT_TENANT_ID,
      };

      // #region agent log
      fetch('http://127.0.0.1:7243/ingest/0a6c4048-1168-4714-a7b6-55bf15a73931',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({location:'graphService.js:206',message:'About to call Graph API',data:{endpoint:'/communications/calls',callbackUri:callRequest.callbackUri,threadId:meetingInfo.threadId,meetingInfoType:callRequest.meetingInfo['@odata.type'],hasTenantId:!!callRequest.tenantId},timestamp:Date.now(),sessionId:'debug-session',runId:'run1',hypothesisId:'A'})}).catch(()=>{});
      // #endregion
      logger.info('Sending call request to Graph API', {
        endpoint: '/communications/calls',
        callbackUri: callRequest.callbackUri,
        threadId: meetingInfo.threadId,
        modalities: callRequest.requestedModalities,
      });

      // Make the call request
      const result = await graphClient
        .api('/communications/calls')
        .post(callRequest);
      // #region agent log
      fetch('http://127.0.0.1:7243/ingest/0a6c4048-1168-4714-a7b6-55bf15a73931',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({location:'graphService.js:216',message:'Graph API POST SUCCESS',data:{callId:result?.id,state:result?.state},timestamp:Date.now(),sessionId:'debug-session',runId:'run1',hypothesisId:'A'})}).catch(()=>{});
      // #endregion

      logger.info('Successfully joined Teams call', {
        callId: result.id,
        state: result.state,
        direction: result.direction,
        threadId: meetingInfo.threadId,
        activeModalities: result.activeModalities,
      });

      return {
        id: result.id,
        state: result.state,
        callbackUri: result.callbackUri,
        threadId: meetingInfo.threadId,
        activeModalities: result.activeModalities,
      };
    } catch (error) {
      // #region agent log
      fetch('http://127.0.0.1:7243/ingest/0a6c4048-1168-4714-a7b6-55bf15a73931',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({location:'graphService.js:233',message:'Graph API POST ERROR',data:{errorMessage:error.message,statusCode:error.statusCode,errorBody:error.body,errorName:error.name,hasResponse:!!error.response},timestamp:Date.now(),sessionId:'debug-session',runId:'run1',hypothesisId:'A'})}).catch(()=>{});
      // #endregion
      logger.error('Failed to join Teams call', {
        error: error.message,
        statusCode: error.statusCode,
        body: error.body,
        responseBody: error.response?.body,
        stack: error.stack,
      });
      throw error;
    }
  }

  /**
   * Extract meeting information from Teams join URL
   * @param {string} joinUrl - Teams meeting join URL
   * @returns {Object} Meeting information with threadId, messageId, and tenantId
   */
  extractMeetingInfoFromUrl(joinUrl) {
    try {
      const url = new URL(joinUrl);
      
      // Try to extract threadId from query params first (for real join URLs)
      let threadId = url.searchParams.get('threadId');
      let messageId = url.searchParams.get('messageId') || '0';
      let tenantId = url.searchParams.get('tenantId');
      
      // If not in query params, try to extract from path (for constructed URLs)
      if (!threadId) {
        // Pattern: /l/meetup-join/19:meeting_THREADID@thread.v2
        const pathMatch = url.pathname.match(/19:meeting_([^@]+)@thread\.v2/);
        if (pathMatch && pathMatch[1]) {
          threadId = pathMatch[1];
          logger.debug('Extracted threadId from URL path', { threadId });
        }
      }
      
      // If still no threadId, try complete thread ID from URL
      if (!threadId) {
        const fullThreadMatch = url.pathname.match(/(19:meeting_[^@]+@thread\.v2)/);
        if (fullThreadMatch && fullThreadMatch[1]) {
          // Already in correct format
          const extractedThreadId = fullThreadMatch[1];
          logger.debug('Extracted full threadId from URL', { threadId: extractedThreadId });
          
          return {
            threadId: extractedThreadId,
            messageId,
            tenantId: tenantId ? decodeURIComponent(tenantId) : null,
          };
        }
      }
      
      if (!threadId) {
        throw new Error('Could not extract threadId from join URL');
      }

      // Ensure threadId is in correct format
      const formattedThreadId = threadId.startsWith('19:meeting_') 
        ? threadId 
        : `19:meeting_${threadId}@thread.v2`;

      logger.debug('Extracted meeting info from URL', {
        threadId: formattedThreadId,
        messageId,
        tenantId,
      });

      return {
        threadId: formattedThreadId,
        messageId,
        tenantId: tenantId ? decodeURIComponent(tenantId) : null,
      };
    } catch (error) {
      logger.error('Failed to parse meeting join URL', {
        joinUrl,
        error: error.message,
      });
      throw new Error(`Invalid Teams meeting join URL: ${error.message}`);
    }
  }

  /**
   * Get call details
   * @param {string} callId - Call ID
   * @returns {Promise<Object>} Call details
   */
  async getCall(callId) {
    if (!graphClient) {
      throw new Error('Microsoft Graph client not initialized');
    }

    try {
      const call = await graphClient
        .api(`/communications/calls/${callId}`)
        .get();
      
      return call;
    } catch (error) {
      logger.error('Failed to get call details', {
        callId,
        error: error.message,
      });
      throw error;
    }
  }

  /**
   * Hang up a call
   * @param {string} callId - Call ID
   * @returns {Promise<void>}
   */
  async hangupCall(callId) {
    if (!graphClient) {
      throw new Error('Microsoft Graph client not initialized');
    }

    try {
      await graphClient
        .api(`/communications/calls/${callId}/hangup`)
        .post({});
      
      logger.info('Successfully hung up call', { callId });
    } catch (error) {
      logger.error('Failed to hang up call', {
        callId,
        error: error.message,
      });
      throw error;
    }
  }
}

// Export singleton instance
module.exports = new GraphService();

