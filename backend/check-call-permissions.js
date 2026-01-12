/**
 * Check if bot has required permissions to join Teams calls
 */

require('dotenv').config();
const { Client } = require('@microsoft/microsoft-graph-client');
const { ClientSecretCredential } = require('@azure/identity');

const logger = console;

async function checkCallPermissions() {
  logger.log('\n=== Checking Bot Call Permissions ===\n');

  // Check environment variables
  logger.log('1. Checking environment variables...');
  const requiredEnvVars = [
    'MicrosoftAppId',
    'MicrosoftAppPassword',
    'MICROSOFT_TENANT_ID',
    'BOT_ENDPOINT',
  ];

  const missingVars = requiredEnvVars.filter(v => !process.env[v]);
  
  if (missingVars.length > 0) {
    logger.error('❌ Missing environment variables:', missingVars.join(', '));
    logger.error('\nAdd these to your .env file:');
    missingVars.forEach(v => {
      logger.error(`${v}=your-${v.toLowerCase().replace(/_/g, '-')}-here`);
    });
    process.exit(1);
  }

  logger.log('✅ All required environment variables present\n');

  // Initialize Graph client
  logger.log('2. Initializing Microsoft Graph client...');
  
  const credential = new ClientSecretCredential(
    process.env.MICROSOFT_TENANT_ID,
    process.env.MicrosoftAppId,
    process.env.MicrosoftAppPassword
  );

  const graphClient = Client.initWithMiddleware({
    authProvider: {
      getAccessToken: async () => {
        const token = await credential.getToken('https://graph.microsoft.com/.default');
        return token.token;
      },
    },
  });

  logger.log('✅ Graph client initialized\n');

  // Get application details
  logger.log('3. Checking application permissions...');
  
  try {
    // Get the service principal (app registration in the tenant)
    const servicePrincipals = await graphClient
      .api('/servicePrincipals')
      .filter(`appId eq '${process.env.MicrosoftAppId}'`)
      .select('id,appId,displayName,appRoles,oauth2PermissionScopes')
      .get();

    if (!servicePrincipals.value || servicePrincipals.value.length === 0) {
      logger.error('❌ Service principal not found for app ID:', process.env.MicrosoftAppId);
      logger.error('\nMake sure your bot is registered in Azure AD.');
      process.exit(1);
    }

    const sp = servicePrincipals.value[0];
    logger.log(`✅ Found service principal: ${sp.displayName}\n`);

    // Get app role assignments (application permissions)
    logger.log('4. Checking granted permissions...');
    
    const appRoleAssignments = await graphClient
      .api(`/servicePrincipals/${sp.id}/appRoleAssignments`)
      .get();

    // Get Microsoft Graph service principal to map permission IDs to names
    const graphSP = await graphClient
      .api('/servicePrincipals')
      .filter("appId eq '00000003-0000-0000-c000-000000000000'")
      .select('id,appRoles')
      .get();

    const graphAppRoles = graphSP.value[0].appRoles;

    // Map assigned permissions
    const grantedPermissions = appRoleAssignments.value.map(assignment => {
      const role = graphAppRoles.find(r => r.id === assignment.appRoleId);
      return role ? role.value : assignment.appRoleId;
    });

    logger.log('\n📋 Granted Application Permissions:');
    grantedPermissions.forEach(perm => {
      logger.log(`   - ${perm}`);
    });

    // Check required permissions for calling
    const requiredPermissions = [
      'Calls.JoinGroupCall.All',
      'Calls.JoinGroupCallAsGuest.All',
      'Calls.AccessMedia.All',
    ];

    logger.log('\n🔍 Required Permissions for Calling:');
    const missingPermissions = [];
    
    requiredPermissions.forEach(perm => {
      const hasPermission = grantedPermissions.includes(perm);
      if (hasPermission) {
        logger.log(`   ✅ ${perm}`);
      } else {
        logger.log(`   ❌ ${perm} - MISSING`);
        missingPermissions.push(perm);
      }
    });

    if (missingPermissions.length > 0) {
      logger.error('\n❌ Missing required permissions!');
      logger.error('\n📝 To fix this:');
      logger.error('1. Go to Azure Portal: https://portal.azure.com');
      logger.error('2. Navigate to: Azure Active Directory → App registrations');
      logger.error(`3. Find your app: ${sp.displayName}`);
      logger.error('4. Click: API permissions (left sidebar)');
      logger.error('5. Click: + Add a permission');
      logger.error('6. Select: Microsoft Graph → Application permissions');
      logger.error('7. Add these permissions:');
      missingPermissions.forEach(perm => {
        logger.error(`   - ${perm}`);
      });
      logger.error('8. Click: Grant admin consent for [Your Organization]');
      logger.error('9. Wait 5-10 minutes for changes to propagate');
      logger.error('10. Run this script again to verify\n');
      process.exit(1);
    }

    logger.log('\n✅ All required permissions granted!\n');

    // Check calling webhook configuration
    logger.log('5. Checking calling webhook configuration...');
    
    const callingWebhook = process.env.BOT_CALLING_WEBHOOK_URL || 
                          `${process.env.BOT_ENDPOINT}/api/calling`;
    
    logger.log(`   Calling webhook URL: ${callingWebhook}`);
    
    if (!callingWebhook.startsWith('https://')) {
      logger.error('❌ Calling webhook must use HTTPS');
      logger.error('\n📝 To fix this:');
      logger.error('1. Make sure ngrok is running: ngrok http 3000');
      logger.error('2. Update BOT_ENDPOINT in .env with ngrok HTTPS URL');
      logger.error('3. Update calling webhook in Azure Bot Service configuration\n');
      process.exit(1);
    }

    logger.log('✅ Calling webhook URL is valid\n');

    logger.log('6. Checking tenant ID...');
    logger.log(`   Tenant ID: ${process.env.MICROSOFT_TENANT_ID}`);
    logger.log('✅ Tenant ID configured\n');

    // Summary
    logger.log('=== ✅ ALL CHECKS PASSED ===\n');
    logger.log('Your bot is configured correctly for joining Teams calls!\n');
    logger.log('Next steps:');
    logger.log('1. Make sure your backend server is running: npm run dev');
    logger.log('2. Make sure ngrok is running and URL matches BOT_ENDPOINT');
    logger.log('3. Update Azure Bot Service calling webhook:');
    logger.log(`   ${callingWebhook}`);
    logger.log('4. Update Teams app manifest with supportsCalling: true');
    logger.log('5. Reinstall the bot in Teams');
    logger.log('6. Add bot to a meeting and it will join the call!\n');

  } catch (error) {
    logger.error('❌ Error checking permissions:', error.message);
    
    if (error.statusCode === 401 || error.statusCode === 403) {
      logger.error('\n🔐 Authentication Error:');
      logger.error('Your app credentials may be incorrect or expired.');
      logger.error('\n📝 To fix this:');
      logger.error('1. Go to Azure Portal → Your Bot → Configuration');
      logger.error('2. Verify Microsoft App ID matches MicrosoftAppId in .env');
      logger.error('3. Click "Manage Password" → Create new client secret');
      logger.error('4. Update MicrosoftAppPassword in .env');
      logger.error('5. Restart your server and try again\n');
    } else {
      logger.error('\nFull error:', error);
    }
    
    process.exit(1);
  }
}

// Run the check
checkCallPermissions().catch(error => {
  logger.error('Unexpected error:', error);
  process.exit(1);
});

