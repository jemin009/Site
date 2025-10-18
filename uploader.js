// uploader.js

document.addEventListener('DOMContentLoaded', () => {
    const form = document.getElementById('upload-form');
    const fileInput = document.getElementById('video-file');
    const button = document.getElementById('upload-button');
    const progressContainer = document.getElementById('progress-container');
    const progressBarFill = document.getElementById('progress-bar-fill');
    const progressPercent = document.getElementById('progress-percent');
    const uploadSpeed = document.getElementById('upload-speed');
    const timeLeft = document.getElementById('time-left');
    const messageArea = document.getElementById('message-area');

    // NEW: Search form elements
    const searchForm = document.getElementById('search-form');
    const searchInput = document.getElementById('search-input');

    let startTime;
    let fileSizeBytes = 0;

    // Helper function to format bytes to KB, MB, GB
    const formatBytes = (bytes, decimals = 2) => {
        if (bytes === 0) return '0 Bytes';
        const k = 1024;
        const dm = decimals < 0 ? 0 : decimals;
        const sizes = ['Bytes', 'KB', 'MB', 'GB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
    }

    // =========================================================
    // 1. SEARCH RESET FEATURE (Client-Side Improvement)
    // =========================================================
    if (searchForm) {
        searchForm.addEventListener('submit', function (e) {
            // If the search input is empty, prevent form submission
            // and redirect to the base URL to show all results.
            if (searchInput.value.trim() === '') {
                e.preventDefault();
                window.location.href = '/'; // Redirects to the home page (app.get('/') route)
            }
            // If there is text, let the form submit normally to the /search route.
        });
    }
    // =========================================================


    // =========================================================
    // 2. AJAX UPLOAD LOGIC
    // =========================================================
    form.addEventListener('submit', function (e) {
        e.preventDefault(); // Prevent default form submission

        // Reset display
        messageArea.innerHTML = '';
        progressBarFill.style.width = '0%';
        progressPercent.innerText = '0%';
        uploadSpeed.innerText = '0 KB/s';
        timeLeft.innerText = 'Calculating...';
        progressContainer.style.display = 'block';
        button.disabled = true; // Disable button during upload
        
        // Get file data and size
        const file = fileInput.files[0];
        if (!file) {
            messageArea.innerHTML = '<div style="color: var(--danger-color); padding: 10px;">Please select a video file.</div>';
            progressContainer.style.display = 'none';
            button.disabled = false;
            return;
        }
        fileSizeBytes = file.size;

        // Collect form data
        const formData = new FormData(form);
        
        // Start time tracking
        startTime = Date.now();

        // ------------------ AJAX Upload using XMLHttpRequest ------------------
        const xhr = new XMLHttpRequest();

        // 1. Progress Event Listener
        xhr.upload.addEventListener('progress', function(event) {
            if (event.lengthComputable) {
                const percentComplete = (event.loaded / event.total) * 100;
                
                // Update Progress Bar
                progressBarFill.style.width = percentComplete.toFixed(2) + '%';
                progressPercent.innerText = percentComplete.toFixed(2) + '%';

                // Calculate Speed and Time Left
                const timeElapsed = (Date.now() - startTime) / 1000; // in seconds
                const bytesPerSecond = event.loaded / timeElapsed;
                const remainingBytes = event.total - event.loaded;
                const remainingTime = remainingBytes / bytesPerSecond; // in seconds
                
                // Update Speed
                uploadSpeed.innerText = formatBytes(bytesPerSecond) + '/s';

                // Update Time Left (Simple formatting)
                if (remainingTime > 60) {
                    timeLeft.innerText = Math.floor(remainingTime / 60) + ' min ' + Math.floor(remainingTime % 60) + ' secs';
                } else if (remainingTime > 0) {
                    timeLeft.innerText = remainingTime.toFixed(0) + ' seconds';
                } else {
                    timeLeft.innerText = 'Finishing...';
                }
            }
        });

        // 2. Load (Completion) Event Listener
        xhr.addEventListener('load', function() {
            progressContainer.style.display = 'none';
            button.disabled = false;
            
            if (xhr.status === 200) {
                // Success from server.js
                messageArea.innerHTML = xhr.responseText; // Server sends HTML div
                form.reset();
            } else {
                // Error from server.js
                messageArea.innerHTML = `<div style="color: var(--danger-color); padding: 10px; border: 1px solid var(--danger-color); border-radius: 5px;">❌ Upload Failed! Server Status: ${xhr.status}. ${xhr.responseText}</div>`;
            }
        });

        // 3. Error Event Listener
        xhr.addEventListener('error', function() {
            progressContainer.style.display = 'none';
            button.disabled = false;
            messageArea.innerHTML = '<div style="color: var(--danger-color);">❌ An error occurred during the upload process.</div>';
        });

        // 4. Send the Request
        xhr.open('POST', form.action);
        xhr.send(formData);
    });
});