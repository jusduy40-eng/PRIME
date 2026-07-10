const express = require('express');
const mysql = require('mysql2/promise');
const cors = require('cors');
const axios = require('axios');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3001;

// Middleware
app.use(cors({
    origin: ['http://localhost:3000', 'https://your-domain.vercel.app'],
    credentials: true
}));
app.use(express.json());

// Database Connection
let db;

async function initDB() {
    try {
        db = await mysql.createConnection({
            host: process.env.DB_HOST,
            user: process.env.DB_USER,
            password: process.env.DB_PASSWORD,
            database: process.env.DB_NAME,
            port: parseInt(process.env.DB_PORT) || 3306
        });
        console.log('✅ Connected to MySQL Database');
    } catch (error) {
        console.error('❌ Database connection failed:', error);
        setTimeout(initDB, 5000);
    }
}

initDB();

// ===== API ROUTES =====

// 1. ตรวจสอบ Discord Token
app.get('/api/auth/check', async (req, res) => {
    try {
        const token = req.headers.authorization?.split(' ')[1];
        
        if (!token) {
            return res.json({ loggedIn: false });
        }

        const response = await axios.get('https://discord.com/api/users/@me', {
            headers: { Authorization: `Bearer ${token}` }
        });

        res.json({
            loggedIn: true,
            user: {
                id: response.data.id,
                username: response.data.username,
                avatar: response.data.avatar 
                    ? `https://cdn.discordapp.com/avatars/${response.data.id}/${response.data.avatar}.png`
                    : `https://cdn.discordapp.com/embed/avatars/${parseInt(response.data.discriminator) % 5}.png`
            }
        });
    } catch (error) {
        res.json({ loggedIn: false });
    }
});

// 2. Discord OAuth2 - Redirect
app.get('/api/auth/discord', (req, res) => {
    const discordAuthUrl = `https://discord.com/api/oauth2/authorize?client_id=${process.env.DISCORD_CLIENT_ID}&redirect_uri=${encodeURIComponent(process.env.DISCORD_REDIRECT_URI)}&response_type=code&scope=identify`;
    res.redirect(discordAuthUrl);
});

// 3. Discord OAuth2 - Callback
app.get('/api/auth/discord/callback', async (req, res) => {
    try {
        const { code } = req.query;

        if (!code) {
            return res.status(400).json({ error: 'No code provided' });
        }

        // แลก code เป็น access token
        const tokenResponse = await axios.post(
            'https://discord.com/api/oauth2/token',
            new URLSearchParams({
                client_id: process.env.DISCORD_CLIENT_ID,
                client_secret: process.env.DISCORD_CLIENT_SECRET,
                grant_type: 'authorization_code',
                code: code,
                redirect_uri: process.env.DISCORD_REDIRECT_URI
            }),
            {
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded'
                }
            }
        );

        const accessToken = tokenResponse.data.access_token;

        // ดึงข้อมูล User
        const userResponse = await axios.get('https://discord.com/api/users/@me', {
            headers: { Authorization: `Bearer ${accessToken}` }
        });

        // ส่ง token กลับไปให้ Frontend
        res.json({
            success: true,
            token: accessToken,
            user: {
                id: userResponse.data.id,
                username: userResponse.data.username,
                avatar: userResponse.data.avatar
            }
        });
    } catch (error) {
        console.error('Discord OAuth error:', error);
        res.status(500).json({ error: 'Authentication failed' });
    }
});

// 4. ลงทะเบียนตัวละคร
app.post('/api/register', async (req, res) => {
    try {
        const { discordId, firstname, lastname, username, avatar } = req.body;

        if (!discordId || !firstname || !lastname) {
            return res.status(400).json({ 
                success: false, 
                message: 'กรุณากรอกข้อมูลให้ครบถ้วน' 
            });
        }

        // ตรวจสอบรูปแบบชื่อ
        const namePattern = /^[A-Za-z]{2,20}$/;
        if (!namePattern.test(firstname) || !namePattern.test(lastname)) {
            return res.status(400).json({ 
                success: false, 
                message: 'ชื่อและนามสกุลต้องเป็นตัวอักษรภาษาอังกฤษ 2-20 ตัวเท่านั้น' 
            });
        }

        // ตรวจสอบว่ามี Discord ID นี้อยู่แล้วหรือไม่
        const [existing] = await db.execute(
            'SELECT discord_id FROM web_registrations WHERE discord_id = ?',
            [discordId]
        );

        if (existing.length > 0) {
            return res.json({ 
                success: false, 
                message: 'คุณได้ลงทะเบียนแล้ว สามารถเข้าเกมได้เลย' 
            });
        }

        // บันทึกข้อมูล
        await db.execute(
            'INSERT INTO web_registrations (discord_id, firstname, lastname, username, avatar) VALUES (?, ?, ?, ?, ?)',
            [discordId, firstname, lastname, username || null, avatar || null]
        );

        res.json({ 
            success: true, 
            message: '✅ ลงทะเบียนสำเร็จ! คุณสามารถเข้าเกม FiveM ได้แล้ว' 
        });

    } catch (error) {
        console.error('Registration error:', error);
        res.status(500).json({ 
            success: false, 
            message: ' เกิดข้อผิดพลาดในการบันทึกข้อมูล' 
        });
    }
});

// 5. ตรวจสอบสถานะการลงทะเบียน
app.get('/api/check-registration/:discordId', async (req, res) => {
    try {
        const { discordId } = req.params;

        const [results] = await db.execute(
            'SELECT * FROM web_registrations WHERE discord_id = ?',
            [discordId]
        );

        if (results.length > 0) {
            res.json({
                registered: true,
                data: results[0]
            });
        } else {
            res.json({ registered: false });
        }
    } catch (error) {
        console.error('Check registration error:', error);
        res.status(500).json({ error: 'Failed to check registration' });
    }
});

// 6. Health Check
app.get('/api/health', (req, res) => {
    res.json({ 
        status: 'ok',
        message: 'Prime Boxing API is running',
        timestamp: new Date().toISOString()
    });
});

// Start Server
app.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 Prime Boxing API running on http://localhost:${PORT}`);
    console.log(`📝 API Health: http://localhost:${PORT}/api/health`);
});