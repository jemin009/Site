const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const sqlite3 = require('sqlite3').verbose(); 
const bcrypt = require('bcrypt');
const session = require('express-session');
const crypto = require('crypto');

const app = express();
const PORT = 3000;

// =========================================================================
// ***** 0. MIDDLEWARE & STATIC FILE SETUP *****
const uploadDir = path.join(__dirname, 'uploads');
app.use('/uploads', express.static(uploadDir)); 

app.use(express.urlencoded({ extended: true })); 
app.use(express.json()); 

// Session Configuration 
app.use(session({
    secret: 'your_super_secure_secret_key_for_session_portal', // CRITICAL: CHANGE THIS!
    resave: false,
    saveUninitialized: true,
    cookie: { maxAge: 1000 * 60 * 60 * 24 } // 24 hours
}));
// =========================================================================

// Helper function to format bytes to KB, MB, GB
const formatBytes = (bytes, decimals = 2) => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const dm = decimals < 0 ? 0 : decimals;
    const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}


// ==================== 1. DATABASE SETUP (USERS Table Updated) ====================
const db = new sqlite3.Database(path.join(__dirname, 'videos.db'), async (err) => {
    if (err) {
        console.error('Error opening database ' + err.message);
    } else {
        console.log('Database connected.');
        
        // 1. VIDEOS Table Setup (Existing)
        db.run(`CREATE TABLE IF NOT EXISTS videos (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            filename TEXT NOT NULL,
            filepath TEXT NOT NULL,
            filesize INTEGER DEFAULT 0,
            uploaded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`);

        // 2. USERS Table Setup (New)
        // CRITICAL UPDATE: 'invitation_code' column added
        db.run(`CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE NOT NULL,
            password TEXT NOT NULL,
            role TEXT NOT NULL, /* super_admin, admin, user */
            invitation_code TEXT UNIQUE, /* Code to allow admin registration */
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`, async (err) => {
            if (err) return console.error('Error creating users table:', err.message);

            // Add invitation_code column if it doesn't exist (Handling your reported SQLITE_ERROR: Cannot add a UNIQUE column)
             db.run(`ALTER TABLE users ADD COLUMN invitation_code TEXT UNIQUE`, (err) => {
                // Ignore error if column already exists or if it's the specific UNIQUE constraint error
                if (err && !err.message.includes("duplicate column name") && !err.message.includes("Cannot add a UNIQUE column")) {
                    console.error('Error adding invitation_code column:', err.message);
                }
            });


            // Initial User Check & Creation (Super Admin/User)
            const hashedPasswordSuperAdmin = await bcrypt.hash('superadmin123', 10); 
            const hashedPasswordUser = await bcrypt.hash('user123', 10);   

            db.get(`SELECT COUNT(*) as count FROM users WHERE role = 'super_admin'`, (err, row) => {
                if (row.count === 0) {
                    db.serialize(() => {
                        db.run(`INSERT INTO users (username, password, role) VALUES (?, ?, ?)`, 
                            ['super_admin', hashedPasswordSuperAdmin, 'super_admin'], 
                            (err) => { if (err) console.error("Super Admin creation error:", err.message); else console.log("Default Super Admin created."); });
                        
                        db.run(`INSERT INTO users (username, password, role) VALUES (?, ?, ?)`, 
                            ['normal_user', hashedPasswordUser, 'user'], 
                            (err) => { if (err) console.error("User creation error:", err.message); else console.log("Default User created."); });
                    });
                }
            });
        });
    }
});


// ==================== 2. UPLOAD CONFIGURATION (MULTER) ====================
if (!fs.existsSync(uploadDir)){
    fs.mkdirSync(uploadDir);
}

const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        cb(null, uploadDir); 
    },
    filename: function (req, file, cb) {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname));
    }
});

const upload = multer({ 
    storage: storage,
    limits: { fileSize: 100 * 1024 * 1024 * 1024 } // 100 GB limit
});


// ==================== 3. AUTHENTICATION MIDDLEWARE ====================
function requireLogin(req, res, next) {
    if (req.session.userId) {
        next();
    } else {
        res.redirect('/login'); 
    }
}

// Check if user is Admin or Super Admin (Allowed to upload/manage files)
function requireAdmin(req, res, next) {
    if (req.session.role === 'admin' || req.session.role === 'super_admin') {
        next(); 
    } else {
        res.status(403).send('Access Denied: Only Admins can manage files.'); 
    }
}

// Check if user is Super Admin (Allowed to generate codes)
function requireSuperAdmin(req, res, next) {
    if (req.session.role === 'super_admin') {
        next(); 
    } else {
        res.status(403).send('Access Denied: Only Super Admin can perform this action.'); 
    }
}


// ==================== 4. DYNAMIC PAGE RENDERING FUNCTION (FIXED) ====================
// Renders the HTML template and injects video data
const renderHomePage = (req, res, videos, searchQuery = '') => {
    // Read the main HTML template
    fs.readFile(path.join(__dirname, 'index.html'), 'utf8', (err, htmlContent) => {
        if (err) {
            console.error('Error reading index.html file:', err.message);
            return res.status(500).send('Server Error: Cannot load template.');
        }
        
        // Inject dynamic values (Session data)
        let finalHtml = htmlContent.replace(
            '',
            searchQuery
        ).replace(
             '',
             // FIX: req.session is now available
             req.session.role || 'guest'
        ).replace(
            '',
            req.session.username ? `Hello, ${req.session.username} (${req.session.role.toUpperCase()})` : 'Welcome'
        );

        let videoCardsHtml = '';
        
        if (videos && videos.length > 0) {
            videoCardsHtml = videos.map(video => {
                const displaySize = formatBytes(video.filesize);
                const showAdminButtons = (req.session.role === 'admin' || req.session.role === 'super_admin') ? 'block' : 'none';

                return `
                    <div class="video-card video-animate" data-video-id="${video.id}">
                        <div class="video-thumbnail">
                            <span class="file-ext">${path.extname(video.filename).toUpperCase().replace('.', '')}</span>
                        </div>
                        <div class="video-info">
                            <h3 id="title-${video.id}">${video.title}</h3>
                            <p>Size: <strong>${displaySize}</strong></p>
                            <p>Uploaded: ${new Date(video.uploaded_at).toLocaleDateString()}</p>
                            <div class="admin-controls" style="display: ${showAdminButtons};">
                                <button class="rename-btn" onclick="renameVideo(${video.id}, '${video.title.replace(/'/g, "\\'")}')">Rename</button>
                                <button class="delete-btn" onclick="deleteVideo(${video.id}, '${video.filename}')">Delete</button>
                            </div>
                            <a href="${video.filepath}" class="download-btn" download>Download</a>
                        </div>
                    </div>
                `;
            }).join('');
        } else {
            videoCardsHtml = `
                <div class="no-results">
                    <p>
                        ${searchQuery ? `❌ No videos found matching "<strong>${searchQuery}</strong>".` : '🚀 No videos uploaded yet.'}
                    </p>
                </div>
            `;
        }

        // Inject the dynamically generated cards into the #video-list container
        finalHtml = finalHtml.replace(
            '<div id="video-list">',
            `<div id="video-list">\n${videoCardsHtml}`
        );

        res.send(finalHtml);
    });
};


// ==================== 5. AUTHENTICATION & REGISTRATION ROUTES ====================

// 5a. GET Login Page (Existing)
app.get('/login', (req, res) => {
    if (req.session.userId) return res.redirect('/');
    fs.readFile(path.join(__dirname, 'login.html'), 'utf8', (err, htmlContent) => {
        if (err) return res.status(500).send('Login template not found.');
        res.send(htmlContent.replace('', ''));
    });
});

// 5b. POST Login Attempt (Existing)
app.post('/login', async (req, res) => {
    const { username, password } = req.body;
    
    db.get(`SELECT * FROM users WHERE username = ?`, [username], async (err, user) => {
        if (err || !user) {
            return sendLoginError(res, 'Invalid Username or Password.');
        }

        const match = await bcrypt.compare(password, user.password);

        if (match) {
            req.session.userId = user.id;
            req.session.username = user.username;
            req.session.role = user.role;
            res.redirect('/');
        } else {
            return sendLoginError(res, 'Invalid Username or Password.');
        }
    });
});
const sendLoginError = (res, message) => {
    fs.readFile(path.join(__dirname, 'login.html'), 'utf8', (err, htmlContent) => {
        if (err) return res.status(500).send('Login template not found.');
        res.status(401).send(htmlContent.replace('', `<div class="message">${message}</div>`));
    });
};

// 5c. GET Registration Page (Existing)
app.get('/register', (req, res) => {
    fs.readFile(path.join(__dirname, 'register.html'), 'utf8', (err, htmlContent) => {
        if (err) return res.status(500).send('Registration template not found.');
        res.send(htmlContent.replace('', ''));
    });
});

// 5d. POST Registration Attempt (Existing)
app.post('/register', async (req, res) => {
    const { username, password, code } = req.body;

    // Check if code exists and is unused
    db.get(`SELECT * FROM users WHERE invitation_code = ?`, [code], async (err, invitee) => {
        if (err || !invitee || invitee.role !== 'admin') {
            return sendRegisterError(res, 'Invalid or expired invitation code.');
        }
        
        // Check if username already exists
        db.get(`SELECT * FROM users WHERE username = ?`, [username], async (err, userExists) => {
            if (userExists) {
                 return sendRegisterError(res, 'Username already taken.');
            }

            const hashedPassword = await bcrypt.hash(password, 10);
            const newUserRole = invitee.role; // The role is set by the invitation code (which is 'admin')

            // Create new user
            db.run(`INSERT INTO users (username, password, role) VALUES (?, ?, ?)`, 
                [username, hashedPassword, newUserRole], 
                function(err) {
                    if (err) {
                        console.error('User creation error:', err.message);
                        return sendRegisterError(res, 'Registration failed due to server error.');
                    }
                    
                    // CRITICAL: Mark the code as used by deleting it from the user who created it
                    db.run(`UPDATE users SET invitation_code = NULL WHERE id = ?`, [invitee.id]);

                    // Login the newly registered user
                    req.session.userId = this.lastID;
                    req.session.username = username;
                    req.session.role = newUserRole;
                    res.redirect('/');
                }
            );
        });
    });
});
const sendRegisterError = (res, message) => {
    fs.readFile(path.join(__dirname, 'register.html'), 'utf8', (err, htmlContent) => {
        if (err) return res.status(500).send('Registration template not found.');
        res.status(400).send(htmlContent.replace('', `<div class="message">${message}</div>`));
    });
};

// 5e. GET Logout (Existing)
app.get('/logout', (req, res) => {
    req.session.destroy(err => {
        if (err) {
            return res.redirect('/');
        }
        res.redirect('/login');
    });
});

// 5f. GET/POST Code Generation (Existing: Super Admin feature)
app.get('/generate-code', requireLogin, requireSuperAdmin, (req, res) => {
    const code = crypto.randomBytes(16).toString('hex').substring(0, 12).toUpperCase(); // 12-char unique code

    // Store the code temporarily in the Super Admin's DB record (as a placeholder for an Admin account)
    // NOTE: The role of the new user will be 'admin' when they register with this code.
    db.run(`UPDATE users SET invitation_code = ? WHERE id = ?`, [code, req.session.userId], function(err) {
        if (err) {
            return res.status(500).send('Error generating code: ' + err.message);
        }
        res.send(`
            <h1>Admin Invitation Code Generated:</h1>
            <p><strong>Code: ${code}</strong></p>
            <p>Share this code with the user who needs to create an Admin account.</p>
            <p>They should go to: <a href="/register">/register</a></p>
            <p>Note: This code is now associated with your Super Admin account and will be removed once someone registers with it.</p>
            <p><a href="/">Go Back Home</a></p>
        `);
    });
});


// ==================== 6. CORE APP ROUTES (Requires Login) ====================

// 6a. HOME PAGE ROUTE (Fetches All Videos - Requires Login)
app.get('/', requireLogin, (req, res) => {
    db.all(`SELECT id, title, filename, filepath, filesize, uploaded_at FROM videos ORDER BY uploaded_at DESC`, [], (err, rows) => {
        if (err) {
            console.error('Database error fetching videos: ' + err.message);
            // FIX: Pass req object to renderHomePage
            return renderHomePage(req, res, []); 
        }
        // FIX: Pass req object to renderHomePage
        renderHomePage(req, res, rows);
    });
});

// 6b. VIDEO SEARCH ROUTE (Requires Login)
app.get('/search', requireLogin, (req, res) => {
    const searchQuery = req.query.q ? req.query.q.trim() : ''; 
    
    if (!searchQuery) {
        return res.redirect('/');
    }
    
    const sql = `SELECT id, title, filename, filepath, filesize, uploaded_at FROM videos WHERE title LIKE ? ORDER BY uploaded_at DESC`;
    const params = [`%${searchQuery}%`]; 

    db.all(sql, params, (err, rows) => {
        if (err) {
            console.error('Database error during search: ' + err.message);
            // FIX: Pass req object to renderHomePage
            return renderHomePage(req, res, [], searchQuery); 
        }
        // FIX: Pass req object to renderHomePage
        renderHomePage(req, res, rows, searchQuery);
    });
});

// 6c. HANDLE VIDEO UPLOAD POST REQUEST (Requires Admin Role)
app.post('/upload-video', requireLogin, requireAdmin, upload.single('video-file'), (req, res) => {
    if (!req.file) {
        return res.status(400).send('No file uploaded.');
    }
    
    const videoTitle = req.body.title || 'Untitled Video';
    const filename = req.file.filename;
    const filePath = '/uploads/' + filename; 
    const fileSize = req.file.size;

    db.run(`INSERT INTO videos (title, filename, filepath, filesize) VALUES (?, ?, ?, ?)`, 
        [videoTitle, filename, filePath, fileSize], 
        function(err) {
            if (err) {
                console.error('Database error during insert: ' + err.message);
                return res.status(500).send('Upload failed due to database error.');
            }
            
            res.status(200).send(`
                <div class="success-message">
                    <h1>✅ Upload Successful!</h1>
                    <p>Video Title: ${videoTitle}</p>
                    <p>File saved as: ${filename}</p>
                    <p>Your video is ready! Please <a href="/">refresh the page</a> to see it in the list.</p>
                </div>
            `);
        }
    );
});


// 6d. HANDLE VIDEO DELETE REQUEST (Existing: Admin Control)
app.post('/delete-video', requireLogin, requireAdmin, (req, res) => {
    const { videoId, filename } = req.body;
    
    if (!videoId || !filename) {
        return res.status(400).send('Missing video ID or filename.');
    }

    // 1. Delete from file system
    const fullPath = path.join(uploadDir, filename);
    fs.unlink(fullPath, (err) => {
        if (err) {
            console.error('Error deleting file from disk: ' + err.message);
            // Continue to delete from DB even if file deletion fails (to clean DB)
        }

        // 2. Delete from database
        db.run(`DELETE FROM videos WHERE id = ?`, [videoId], function(err) {
            if (err) {
                console.error('Error deleting video from DB: ' + err.message);
                return res.status(500).send('Deletion failed due to database error.');
            }
            res.status(200).send('Video deleted successfully.');
        });
    });
});

// 6e. HANDLE VIDEO RENAME REQUEST (Existing: Admin Control)
app.post('/rename-video', requireLogin, requireAdmin, (req, res) => {
    const { videoId, newTitle } = req.body;
    
    if (!videoId || !newTitle) {
        return res.status(400).send('Missing video ID or new title.');
    }

    // Update title in database
    db.run(`UPDATE videos SET title = ? WHERE id = ?`, [newTitle, videoId], function(err) {
        if (err) {
            console.error('Error renaming video in DB: ' + err.message);
            return res.status(500).send('Renaming failed due to database error.');
        }
        res.status(200).send('Video title updated successfully.');
    });
});


// IMPORTANT: ALL STATIC FILES
app.use(express.static(path.join(__dirname))); 

// ==================== 7. START THE SERVER ====================
// Local running ke liye, sirf jab file directly chalti hai.
if (require.main === module) {
    app.listen(PORT, () => {
        console.log(`Server is running at http://localhost:${PORT}`);
        console.log(`Default Super Admin: super_admin/superadmin123`);
        console.log(`Default User: normal_user/user123`);
    });
} else {
    // Netlify ke liye Express app ko export karein
    module.exports = app;
}