
// 增强的管理员页面JavaScript
const ADMIN_CONFIG = {
    API_BASE: 'https://gcar.pythonanywhere.com/api',
    TIMEOUT: 10000,
    RETRY_COUNT: 3
};

// 增强的fetch函数
async function enhancedFetch(url, options = {}) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), ADMIN_CONFIG.TIMEOUT);
    
    try {
        const response = await fetch(url, {
            ...options,
            signal: controller.signal,
            headers: {
                'Content-Type': 'application/json',
                ...options.headers
            }
        });
        
        clearTimeout(timeoutId);
        
        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }
        
        return response;
    } catch (error) {
        clearTimeout(timeoutId);
        
        if (error.name === 'AbortError') {
            throw new Error('请求超时，请检查网络连接');
        }
        
        throw error;
    }
}

// 显示错误信息
function showError(message, details = '') {
    console.error('管理员页面错误:', message, details);
    
    // 创建错误提示
    const errorDiv = document.createElement('div');
    errorDiv.className = 'admin-error';
    errorDiv.style.cssText = `
        position: fixed;
        top: 20px;
        right: 20px;
        background: #f44336;
        color: white;
        padding: 15px 20px;
        border-radius: 5px;
        z-index: 10000;
        max-width: 300px;
        box-shadow: 0 2px 10px rgba(0,0,0,0.3);
    `;
    
    errorDiv.innerHTML = `
        <strong>连接错误</strong><br>
        ${message}
        ${details ? `<br><small>${details}</small>` : ''}
        <button onclick="this.parentElement.remove()" style="
            float: right;
            background: none;
            border: none;
            color: white;
            cursor: pointer;
            font-size: 18px;
            margin-left: 10px;
        ">×</button>
    `;
    
    document.body.appendChild(errorDiv);
    
    // 5秒后自动移除
    setTimeout(() => {
        if (errorDiv.parentElement) {
            errorDiv.remove();
        }
    }, 5000);
}

// 测试API连接
async function testAPIConnection() {
    try {
        console.log('🔍 测试管理员API连接...');
        
        const response = await enhancedFetch(`${ADMIN_CONFIG.API_BASE}/search_users?query=test`);
        const data = await response.json();
        
        console.log('✅ API连接测试成功');
        return true;
    } catch (error) {
        console.error('❌ API连接测试失败:', error);
        showError('无法连接到服务器', error.message);
        return false;
    }
}

// 页面加载时测试连接
document.addEventListener('DOMContentLoaded', function() {
    setTimeout(testAPIConnection, 1000);
});
