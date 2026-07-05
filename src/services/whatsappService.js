const fs = require('fs');
const path = require('path');
const venom = require('venom-bot');

class WhatsAppService {
  constructor() {
    this.client = null;
    this.isConnected = false;
    this.qrCode = null;
    this.connectionStatus = 'disconnected';
    this.authDir = path.join(__dirname, '../../whatsapp_auth');
    this.qrFile = path.join(__dirname, '../../whatsapp_auth/qrcode.txt');
    this.messageQueue = [];
    this.isProcessingQueue = false;
    this.reconnectAttempts = 0;
    this.maxReconnectAttempts = 5;
    
    // Ensure auth directory exists
    if (!fs.existsSync(this.authDir)) {
      fs.mkdirSync(this.authDir, { recursive: true });
    }
  }

  // Initialize WhatsApp connection with QR code
  async initialize() {
    try {
      console.log('[WHATSAPP] Initializing WhatsApp connection...');
      
      // Reset reconnect attempts on new initialization
      this.reconnectAttempts = 0;
      
      this.client = await venom.create(
        {
          session: 'autopay-session',
          multidevice: true,
          headless: 'new', // Use new headless mode
          usePairingCode: false, // Use QR code for stability
          logLevel: 'error',
        },
        (base64Qrimg, asciiQrimg, qrcodeUrl) => {
          // This callback is called when QR code is generated
          // base64Qrimg is the base64 image of QR code
          console.log('[WHATSAPP] QR Code callback received');
          console.log('[WHATSAPP] QR Code type:', typeof base64Qrimg);
          console.log('[WHATSAPP] QR Code length:', base64Qrimg ? base64Qrimg.length : 0);
          console.log('[WHATSAPP] QR Code URL:', qrcodeUrl);
          
          // Handle different QR code formats
          let qrData = base64Qrimg;
          if (qrcodeUrl && !qrData) {
            qrData = qrcodeUrl;
          }
          
          this.qrCode = qrData;
          this.connectionStatus = 'scanning';
          console.log('[WHATSAPP] QR Code generated, scan with WhatsApp');
          
          // Save QR code to file for frontend access
          try {
            fs.writeFileSync(this.qrFile, qrData);
            console.log('[WHATSAPP] QR Code saved to file:', this.qrFile);
          } catch (e) {
            console.error('[WHATSAPP] Failed to save QR to file:', e);
          }
        },
        (statusSession) => {
          console.log('[WHATSAPP] Status callback:', JSON.stringify(statusSession));
          // Handle connection status changes
          if (statusSession && typeof statusSession === 'object') {
            const status = statusSession.status || statusSession;
            console.log('[WHATSAPP] Status code:', status);
            
            // Status 300 = connected, 400 = disconnected, 500 = error
            if (status === 300 || status === 'inChat' || status === 'browserClose') {
              this.isConnected = true;
              this.connectionStatus = 'connected';
              this.qrCode = null;
              console.log('[WHATSAPP] Connected successfully!');
              
              // Clear QR file
              try {
                if (fs.existsSync(this.qrFile)) {
                  fs.unlinkSync(this.qrFile);
                }
              } catch (e) {
                // ignore
              }
              
              // Process queued messages
              this.processMessageQueue();
            }
          }
        }
      );

      console.log('[WHATSAPP] Venom client created successfully');
      return true;
    } catch (error) {
      console.error('[WHATSAPP] Initialization error:', error);
      this.connectionStatus = 'error';
      this.isConnected = false;
      return false;
    }
  }

  // Initialize WhatsApp with pairing code
  async initializeWithPairingCode(phoneNumber) {
    try {
      console.log('[WHATSAPP] Initializing WhatsApp with pairing code for:', phoneNumber);
      
      // Clear existing auth
      if (fs.existsSync(this.authDir)) {
        fs.rmSync(this.authDir, { recursive: true, force: true });
      }
      fs.mkdirSync(this.authDir, { recursive: true });
      
      // Format phone number (62xxx)
      const formattedPhone = phoneNumber.replace(/^0/, '62').replace(/\D/g, '');
      
      this.client = await venom.create(
        {
          session: 'autopay-session',
          multidevice: true,
          headless: 'new',
          usePairingCode: true,
          phoneNumber: formattedPhone,
          logLevel: 'error',
        },
        (base64Qrimg, asciiQrimg, qrcodeUrl) => {
          // This callback is called when QR code is generated (fallback)
          this.qrCode = base64Qrimg;
          this.connectionStatus = 'scanning';
          console.log('[WHATSAPP] QR Code generated (fallback), scan with WhatsApp');
        },
        (statusSession) => {
          console.log('[WHATSAPP] Status:', JSON.stringify(statusSession));
        }
      );

      this.isConnected = true;
      this.connectionStatus = 'connected';
      this.qrCode = null;
      console.log('[WHATSAPP] Connected successfully!');
      
      return true;
    } catch (error) {
      console.error('[WHATSAPP] Initialization with pairing code error:', error);
      this.connectionStatus = 'error';
      this.isConnected = false;
      return false;
    }
  }

  // Format phone number to WhatsApp format (62xxx for Indonesia)
  formatPhoneNumber(phone) {
    let formatted = phone.replace(/^0/, '');
    if (!formatted.startsWith('62')) {
      formatted = '62' + formatted;
    }
    // Remove any non-numeric characters
    formatted = formatted.replace(/\D/g, '');
    return formatted;
  }

  // Send message via venom-bot
  async sendMessage(to, message) {
    if (!this.client || !this.isConnected) {
      console.log('[WHATSAPP] Not connected, queuing message');
      this.messageQueue.push({ to, message });
      return { success: false, message: 'Not connected, message queued' };
    }

    try {
      const formattedPhone = this.formatPhoneNumber(to) + '@c.us';
      
      await this.client.sendText(formattedPhone, message);
      
      console.log(`[WHATSAPP] Message sent successfully to ${to}`);
      return { success: true, message: 'Message sent successfully' };
    } catch (error) {
      console.error('[WHATSAPP] Error sending message:', error);
      return { success: false, error: error.message };
    }
  }

  // Process queued messages
  async processMessageQueue() {
    if (this.isProcessingQueue || this.messageQueue.length === 0) {
      return;
    }

    this.isProcessingQueue = true;
    console.log(`[WHATSAPP] Processing ${this.messageQueue.length} queued messages`);

    while (this.messageQueue.length > 0) {
      const { to, message } = this.messageQueue.shift();
      await this.sendMessage(to, message);
      // Small delay between messages
      await new Promise(resolve => setTimeout(resolve, 1000));
    }

    this.isProcessingQueue = false;
  }

  // Send pairing code
  async sendPairingCode(phone, code, role) {
    const message = `🔐 *Kode Pendaftaran AUTOPAY*\n\nKode verifikasi Anda: *${code}*\n\nKode ini berlaku selama 15 menit.\n\nJika Anda tidak meminta kode ini, abaikan pesan ini.`;
    return await this.sendMessage(phone, message);
  }

  // Send password reset code
  async sendPasswordResetCode(phone, code) {
    const message = `🔑 *Reset Password AUTOPAY*\n\nKode reset password Anda: *${code}*\n\nKode ini berlaku selama 1 jam.\n\nJika Anda tidak meminta reset password, abaikan pesan ini.`;
    return await this.sendMessage(phone, message);
  }

  // Send order notification
  async sendOrderNotification(phone, orderNumber, totalAmount) {
    const message = `📦 *Pesanan Baru AUTOPAY*\n\nNomor Pesanan: *${orderNumber}*\nTotal: *Rp ${totalAmount.toLocaleString('id-ID')}*\n\nTerima kasih telah berbelanja di AUTOPAY!`;
    return await this.sendMessage(phone, message);
  }

  // Send payment success notification
  async sendPaymentSuccess(phone, orderNumber) {
    const message = `✅ *Pembayaran Berhasil*\n\nPembayaran untuk pesanan *${orderNumber}* telah dikonfirmasi.\n\nLink download akan dikirim segera.`;
    return await this.sendMessage(phone, message);
  }

  // Get QR code for pairing
  getQRCode() {
    return this.qrCode;
  }

  // Check connection status
  getStatus() {
    return {
      isConnected: this.isConnected,
      connectionStatus: this.connectionStatus,
      qrCode: this.qrCode,
      queuedMessages: this.messageQueue.length
    };
  }

  // Logout and clear session
  async logout() {
    if (this.client) {
      try {
        await this.client.logout();
      } catch (e) {
        console.error('[WHATSAPP] Logout error:', e);
      }
      this.client = null;
      this.isConnected = false;
      this.connectionStatus = 'disconnected';
      this.qrCode = null;
      
      // Clear auth files
      if (fs.existsSync(this.authDir)) {
        fs.rmSync(this.authDir, { recursive: true, force: true });
        fs.mkdirSync(this.authDir, { recursive: true });
      }
      
      console.log('[WHATSAPP] Logged out successfully');
      return true;
    }
    return false;
  }
}

module.exports = new WhatsAppService();
