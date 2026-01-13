const express = require('express');
const cors = require('cors');
const { exec } = require('child_process');
const ytdlp = require('yt-dlp-exec'); // If you have yt-dlp-exec installed
const fs = require('fs');
const app = express();

app.use(cors());
app.use(express.json());

// Middleware for logging
app.use((req, res, next) => {
    console.log(`${req.method} ${req.url}`);
    next();
});

// 1. Video info aur quality formats endpoint (FIXED)
app.get('/video-info', async (req, res) => {
    let videoURL = req.query.url;

    if (!videoURL) {
        return res.status(400).json({ error: "URL parameter is required" });
    }

    // Short URL conversion
    if (videoURL.includes("youtu.be")) {
        const parts = videoURL.split("youtu.be/");
        if (parts.length > 1) {
            const id = parts[1].split("?")[0].split("&")[0];
            videoURL = `https://www.youtube.com/watch?v=${id}`;
        }
    }

    // YouTube Shorts URL conversion
    if (videoURL.includes("shorts/")) {
        const videoId = videoURL.split("shorts/")[1].split("?")[0];
        videoURL = `https://www.youtube.com/watch?v=${videoId}`;
    }

    console.log("Processing URL:", videoURL);

    try {
        // Option 1: Using yt-dlp-exec package (recommended)
        let info;
        try {
            info = await ytdlp(videoURL, {
                dumpJson: true,
                noCheckCertificates: true,
                preferFreeFormats: true,
                youtubeSkipDashManifest: true,
                userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                addHeader: ['referer:youtube.com']
            });
        } catch (ytdlpError) {
            console.log("yt-dlp-exec failed, trying alternative...");
            
            // Option 2: Direct command execution (fallback)
            const command = `yt-dlp --dump-json --no-check-certificates "${videoURL}"`;
            
            info = await new Promise((resolve, reject) => {
                exec(command, (error, stdout, stderr) => {
                    if (error) {
                        console.error("Command error:", stderr);
                        reject(error);
                        return;
                    }
                    try {
                        const data = JSON.parse(stdout);
                        resolve(data);
                    } catch (parseError) {
                        reject(parseError);
                    }
                });
            });
        }

        if (!info) {
            return res.status(404).json({ error: "No video information found" });
        }

        // Check available formats
        const formats = info.formats || [];
        
        if (formats.length === 0) {
            return res.status(404).json({ error: "No downloadable formats available" });
        }

        // Filter and organize formats
        const availableFormats = formats
            .filter(f => {
                // Include formats with both video and audio, or video only
                const hasVideo = f.vcodec && f.vcodec !== 'none';
                const hasAudio = f.acodec && f.acodec !== 'none';
                return hasVideo && f.ext === 'mp4';
            })
            .map(f => ({
                quality: f.format_note || `${f.height}p` || 'Unknown',
                resolution: f.resolution || 'N/A',
                filesize: f.filesize ? Math.round(f.filesize / (1024 * 1024)) + ' MB' : 'Unknown',
                extension: f.ext || 'mp4',
                url: f.url || '',
                format_id: f.format_id,
                has_audio: f.acodec !== 'none',
                has_video: f.vcodec !== 'none'
            }))
            .filter(f => f.has_video) // Ensure it has video
            .sort((a, b) => {
                // Sort by resolution (descending)
                const aHeight = parseInt(a.resolution.split('x')[1]) || 0;
                const bHeight = parseInt(b.resolution.split('x')[1]) || 0;
                return bHeight - aHeight;
            })
            .slice(0, 8); // Limit to top 8 formats

        // Also get combined formats (video+audio merged)
        const combinedFormats = formats
            .filter(f => {
                const hasVideo = f.vcodec && f.vcodec !== 'none';
                const hasAudio = f.acodec && f.acodec !== 'none';
                return hasVideo && hasAudio;
            })
            .map(f => ({
                quality: f.format_note || `${f.height}p` || 'Unknown',
                resolution: f.resolution || 'N/A',
                filesize: f.filesize ? Math.round(f.filesize / (1024 * 1024)) + ' MB' : 'Unknown',
                extension: f.ext || 'mp4',
                url: f.url || '',
                format_id: f.format_id
            }))
            .slice(0, 5);

        const response = {
            success: true,
            title: info.title || "YouTube Video",
            thumbnail: info.thumbnail || info.thumbnails?.[0]?.url || '',
            duration: info.duration_string || info.duration || 0,
            uploader: info.uploader || 'Unknown',
            formats: availableFormats.length > 0 ? availableFormats : combinedFormats,
            total_formats: availableFormats.length + combinedFormats.length
        };

        console.log(`Found ${response.formats.length} formats for: ${response.title}`);
        res.json(response);

    } catch (error) {
        console.error("Error Details:", {
            message: error.message,
            stack: error.stack,
            url: videoURL
        });
        
        res.status(500).json({ 
            error: "Failed to fetch video info",
            details: error.message,
            suggestion: "Make sure yt-dlp is installed on your system"
        });
    }
});

// 2. Download endpoint (optional - for direct download)
app.get('/download', async (req, res) => {
    const { url, format } = req.query;
    
    if (!url) {
        return res.status(400).json({ error: "URL is required" });
    }

    try {
        // Get download URL for specific format
        const command = format ? 
            `yt-dlp -f ${format} -g "${url}"` :
            `yt-dlp -f best -g "${url}"`;
        
        exec(command, (error, stdout, stderr) => {
            if (error) {
                console.error("Download error:", stderr);
                return res.status(500).json({ error: "Failed to get download link" });
            }
            
            const downloadUrl = stdout.trim();
            if (!downloadUrl) {
                return res.status(404).json({ error: "No download URL found" });
            }
            
            // Redirect to direct download link
            res.redirect(downloadUrl);
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// 3. Health check endpoint
app.get('/health', (req, res) => {
    res.json({ 
        status: 'running', 
        message: 'YouTube Downloader API',
        timestamp: new Date().toISOString()
    });
});

// Error handling middleware
app.use((err, req, res, next) => {
    console.error('Unhandled error:', err);
    res.status(500).json({ 
        error: 'Internal server error',
        message: err.message 
    });
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
    console.log(`🚀 Server running on port ${PORT}`);
    console.log(`📺 YouTube Downloader API ready`);
    console.log(`🌐 Health check: http://localhost:${PORT}/health`);
});