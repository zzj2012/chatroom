// API 基础URL
const API_URL = 'https://gcar.pythonanywhere.com';
const API_BASE = `${API_URL}/api`; // 修正API基础路径

// 全局变量
let currentUser = null;
let currentRoom = null;
// let selectedFile = null; // 文件上传功能已禁用
let lastUserAction = 0; // 记录用户最后操作时间
let isUserAction = false; // 标记是否为用户主动操作

// 自动刷新相关变量
let messageRefreshInterval = null;
let invitationRefreshInterval = null;
let roomListRefreshInterval = null;
let roomMembersRefreshInterval = null; // 新增：专门刷新聊天室成员
let userStatusCheckInterval = null; // 用户状态检查间隔器
let lastMessageCount = 0;
let lastInvitationCount = 0;
let lastRoomCount = 0;
let lastMemberCount = 0; // 新增：记录成员数变化
let refreshFailCount = 0;
let lastActivityTime = Date.now();
let isActivelyRefreshing = false;
let lastRoomStates = new Map(); // 存储上次聊天室状态
const MAX_FAIL_COUNT = 3;

// 刷新频率配置 (毫秒)
const REFRESH_INTERVALS = {
    MESSAGE_ULTRA_FAST: 300,   // 超活跃时：0.3秒刷新消息 (进一步提速)
    MESSAGE_FAST: 500,      // 有活动时：0.5秒刷新消息 (进一步提速)
    MESSAGE_NORMAL: 1000,   // 正常情况：1秒刷新消息 (大幅提速)
    MESSAGE_SLOW: 3000,     // 空闲时：3秒刷新消息 (大幅提速)
    INVITATION: 2000,       // 邀请：2秒 (大幅提速)
    ROOM_LIST: 3000,       // 聊天室列表：3秒 (再次提速，实时检测成员变动)
    ROOM_MEMBERS: 500,     // 聊天室成员：0.5秒 (成员数超快刷新)
    ACTIVITY_TIMEOUT: 30000, // 30秒无活动后进入慢速模式 (减少时间)
    ULTRA_FAST_TIMEOUT: 8000 // 8秒超活跃模式 (减少时间)
};

// 页面加载完成后执行
document.addEventListener('DOMContentLoaded', function() {
    // 检查是否已登录
    const savedUser = localStorage.getItem('currentUser');
    if (savedUser && window.location.pathname.includes('chat.html')) {
        currentUser = JSON.parse(savedUser);
        initChat();
    } else if (savedUser && window.location.pathname.includes('index.html')) {
        // 已登录用户访问登录页，重定向到聊天页
        window.location.href = 'chat.html';
    }
    
    // 监听页面可见性变化
    document.addEventListener('visibilitychange', handleVisibilityChange);
});

// 处理页面可见性变化
function handleVisibilityChange() {
    if (document.hidden) {
        // 页面隐藏时暂停刷新
        stopAutoRefresh();
        updateRefreshStatus('offline', '已暂停更新');
    } else {
        // 页面显示时恢复刷新
        if (currentUser) {
            startAutoRefresh();
            // 立即刷新一次数据
            if (currentRoom) {
                loadMessages();
            }
            loadInvitations();
            loadUserRooms();
        }
    }
}

// 显示消息
function showMessage(text, type = 'info') {
    const messageDiv = document.getElementById('message');
    if (messageDiv) {
        messageDiv.textContent = text;
        messageDiv.className = `message ${type}`;
        messageDiv.style.display = 'block';
        
        // 3秒后自动隐藏
        setTimeout(() => {
            messageDiv.style.display = 'none';
        }, 3000);
    } else {
        alert(text);
    }
}

// 切换登录注册表单
function showLogin() {
    document.getElementById('login-form').style.display = 'block';
    document.getElementById('register-form').style.display = 'none';
    document.querySelector('.tab-btn.active').classList.remove('active');
    event.target.classList.add('active');
}

function showRegister() {
    document.getElementById('login-form').style.display = 'none';
    document.getElementById('register-form').style.display = 'block';
    document.querySelector('.tab-btn.active').classList.remove('active');
    event.target.classList.add('active');
}

// 用户注册
async function register(event) {
    event.preventDefault();
    
    const username = document.getElementById('register-username').value.trim();
    const password = document.getElementById('register-password').value.trim();
    const confirmPassword = document.getElementById('confirm-password').value.trim();
    
    if (password !== confirmPassword) {
        showMessage('两次输入的密码不一致', 'error');
        return;
    }
    
    try {
        // 创建一个10秒超时的控制器
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 10000);
        
        const response = await fetch(`${API_BASE}/register`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ username, password }),
            signal: controller.signal
        });
        
        clearTimeout(timeoutId);
        const data = await response.json();
        
        if (response.ok) {
            // 注册成功后直接使用返回的用户信息进行登录
            if (data.user) {
                currentUser = data.user;
                localStorage.setItem('currentUser', JSON.stringify(currentUser));
                showMessage('注册成功！正在进入聊天室...', 'success');
                
                // 直接跳转到聊天界面
                setTimeout(() => {
                    window.location.href = 'chat.html';
                }, 1000);
            } else {
                // 如果没有返回用户信息，提示登录
                showMessage('注册成功，请登录', 'success');
                showLogin();
                document.getElementById('login-username').value = username;
            }
        } else {
            showMessage(data.error || '注册失败', 'error');
        }
    } catch (error) {
        if (error.name === 'AbortError') {
            showMessage('请求超时，请检查网络连接', 'error');
        } else if (error.message.includes('Failed to fetch')) {
            showMessage('无法连接到服务器，请检查服务器是否运行', 'error');
        } else {
            showMessage('网络错误，请稍后重试', 'error');
        }
        console.error('Register error:', error);
    }
}

// 用户登录
async function login(event) {
    event.preventDefault();
    
    const username = document.getElementById('login-username').value.trim();
    const password = document.getElementById('login-password').value.trim();
    
    try {
        // 创建一个10秒超时的控制器
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 10000);
        
        const response = await fetch(`${API_BASE}/login`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ username, password }),
            signal: controller.signal
        });
        
        clearTimeout(timeoutId);
        const data = await response.json();
        
        if (response.ok) {
            currentUser = {
                id: data.user_id,
                username: data.username,
                is_admin: data.is_admin
            };
            localStorage.setItem('currentUser', JSON.stringify(currentUser));
            
            // 存储用户信息供管理员页面使用
            const userInfo = {
                user_id: data.user_id,
                username: data.username,
                is_admin: data.is_admin
            };
            localStorage.setItem('userInfo', JSON.stringify(userInfo));
            
            // 根据用户类型跳转到不同页面
            if (data.is_admin) {
                window.location.href = 'admin_final.html';
            } else {
                window.location.href = 'chat.html';
            }
        } else {
            showMessage(data.error || '登录失败', 'error');
        }
    } catch (error) {
        if (error.name === 'AbortError') {
            showMessage('请求超时，请检查网络连接', 'error');
        } else if (error.message.includes('Failed to fetch')) {
            showMessage('无法连接到服务器，请检查服务器是否运行', 'error');
        } else {
            showMessage('网络错误，请稍后重试', 'error');
        }
        console.error('Login error:', error);
    }
}

// 退出登录
function logout() {
    // 停止所有自动刷新
    stopAutoRefresh();
    
    localStorage.removeItem('currentUser');
    currentUser = null;
    currentRoom = null;
    window.location.href = 'index.html';
}

// 初始化聊天页面
async function initChat() {
    if (!currentUser) {
        window.location.href = 'index.html';
        return;
    }
    
    document.getElementById('user-name').textContent = currentUser.username;
    
    // 显示状态指示器
    document.getElementById('refresh-status').style.display = 'flex';
    
    // 加载用户的聊天室列表
    await loadUserRooms();
    
    // 加载邀请列表
    await loadInvitations();
    
    // 启动自动刷新
    startAutoRefresh();
    
    // 添加用户活动监听
    addActivityListeners();
}

// 启动自动刷新
function startAutoRefresh() {
    // 停止现有的定时器
    stopAutoRefresh();
    
    // 重置失败计数和状态
    refreshFailCount = 0;
    isActivelyRefreshing = true;
    lastActivityTime = Date.now();
    updateRefreshStatus('online', '实时更新中');
    
    // 每2秒刷新邀请列表 (大幅提速)
    invitationRefreshInterval = setInterval(async () => {
        try {
            await loadInvitations(true); // 静默刷新
            refreshFailCount = 0; // 成功时重置计数
        } catch (error) {
            handleRefreshError('邀请');
        }
    }, REFRESH_INTERVALS.INVITATION);
    
    // 每3秒刷新聊天室列表 (再次提速，检测成员变动)
    roomListRefreshInterval = setInterval(async () => {
        try {
            const hasChanges = await loadUserRooms(true); // 静默刷新
            refreshFailCount = 0; // 成功时重置计数
            
            // 只有在真正有新消息变化时才记录活动
            if (hasChanges) {
                recordUserActivity();
                console.log('聊天室列表有变化，记录用户活动');
            }
        } catch (error) {
            handleRefreshError('聊天室列表');
        }
    }, REFRESH_INTERVALS.ROOM_LIST);
    
    // 每1.5秒刷新当前聊天室成员 (新增：实时检测成员变化)
    if (currentRoom) {
        roomMembersRefreshInterval = setInterval(async () => {
            try {
                await refreshRoomMembers();
                refreshFailCount = 0;
            } catch (error) {
                handleRefreshError('聊天室成员');
            }
        }, REFRESH_INTERVALS.ROOM_MEMBERS);
    }
    
    // 每10秒检查用户状态（检查是否被删除）
    userStatusCheckInterval = setInterval(async () => {
        try {
            await checkUserStatus();
        } catch (error) {
            console.error('用户状态检查失败:', error);
        }
    }, 10000); // 10秒检查一次
    
    // 启动智能消息刷新
    startSmartMessageRefresh();
}

// 智能消息刷新 - 根据活动状态调整频率
function startSmartMessageRefresh() {
    if (!currentRoom) return;
    
    // 清除现有的消息刷新定时器
    if (messageRefreshInterval) {
        clearInterval(messageRefreshInterval);
    }
    
    // 计算刷新间隔
    const now = Date.now();
    const timeSinceActivity = now - lastActivityTime;
    let refreshInterval;
    
    if (timeSinceActivity < REFRESH_INTERVALS.ULTRA_FAST_TIMEOUT) {
        // 超活跃状态：使用超快速刷新
        refreshInterval = REFRESH_INTERVALS.MESSAGE_ULTRA_FAST;
        updateRefreshStatus('online', '超高频更新中');
    } else if (timeSinceActivity < REFRESH_INTERVALS.ACTIVITY_TIMEOUT) {
        // 活跃状态：使用快速刷新
        refreshInterval = REFRESH_INTERVALS.MESSAGE_FAST;
        updateRefreshStatus('online', '高频更新中');
    } else {
        // 空闲状态：使用慢速刷新
        refreshInterval = REFRESH_INTERVALS.MESSAGE_SLOW;
        updateRefreshStatus('online', '正常更新中');
    }
    
    messageRefreshInterval = setInterval(async () => {
        try {
            const hadNewMessages = await loadMessages(true); // 静默刷新
            refreshFailCount = 0; // 成功时重置计数
            
            // 如果有新消息，记录活动时间并切换到快速模式
            if (hadNewMessages) {
                lastActivityTime = Date.now();
                // 重新启动智能刷新以切换到快速模式
                setTimeout(() => startSmartMessageRefresh(), 100);
            } else {
                // 检查是否需要切换刷新频率
                const currentTime = Date.now();
                const currentTimeSinceActivity = currentTime - lastActivityTime;
                
                if (currentTimeSinceActivity >= REFRESH_INTERVALS.ACTIVITY_TIMEOUT && 
                    refreshInterval !== REFRESH_INTERVALS.MESSAGE_SLOW) {
                    // 切换到慢速模式
                    startSmartMessageRefresh();
                }
            }
        } catch (error) {
            handleRefreshError('消息');
        }
    }, refreshInterval);
}

// 记录用户活动（发送消息、点击等）
function recordUserActivity() {
    lastActivityTime = Date.now();
    lastUserAction = Date.now(); // 记录用户操作时间
    
    if (isActivelyRefreshing && currentRoom) {
        // 如果当前不是快速刷新模式，切换到快速模式
        startSmartMessageRefresh();
    }
}

// 添加用户活动监听器
function addActivityListeners() {
    // 监听消息输入
    const messageInput = document.getElementById('message-input');
    if (messageInput) {
        messageInput.addEventListener('focus', recordUserActivity);
        messageInput.addEventListener('keypress', recordUserActivity);
    }
    
    // 监听鼠标点击和键盘活动
    document.addEventListener('click', recordUserActivity);
    document.addEventListener('keypress', recordUserActivity);
    
    // 监听滚动活动
    const messagesContainer = document.getElementById('messages-container');
    if (messagesContainer) {
        messagesContainer.addEventListener('scroll', recordUserActivity);
    }
}

// 处理刷新错误
function handleRefreshError(type) {
    refreshFailCount++;
    console.warn(`${type}刷新失败，失败次数: ${refreshFailCount}`);
    
    if (refreshFailCount >= MAX_FAIL_COUNT) {
        updateRefreshStatus('error', '连接异常');
        // 可以考虑增加重连间隔
        setTimeout(() => {
            if (refreshFailCount >= MAX_FAIL_COUNT) {
                console.log('尝试重新连接...');
                startAutoRefresh();
            }
        }, 30000); // 30秒后尝试重连
    }
}

// 更新刷新状态
function updateRefreshStatus(status, text) {
    const statusElement = document.getElementById('refresh-status');
    const statusDot = statusElement?.querySelector('.status-dot');
    const statusText = statusElement?.querySelector('.status-text');
    
    if (statusDot && statusText) {
        // 重置所有状态类
        statusDot.className = 'status-dot';
        
        // 根据状态添加对应的类
        if (status === 'offline') {
            statusDot.classList.add('offline');
        } else if (status === 'error') {
            statusDot.classList.add('error');
        }
        
        // 更新状态文本并添加时间戳
        const now = new Date();
        const timeString = now.toLocaleTimeString('zh-CN', { 
            hour: '2-digit', 
            minute: '2-digit',
            second: '2-digit'
        });
        statusText.textContent = `${text} (${timeString})`;
    }
}

// 停止自动刷新
function stopAutoRefresh() {
    isActivelyRefreshing = false;
    
    if (messageRefreshInterval) {
        clearInterval(messageRefreshInterval);
        messageRefreshInterval = null;
    }
    if (invitationRefreshInterval) {
        clearInterval(invitationRefreshInterval);
        invitationRefreshInterval = null;
    }
    if (roomListRefreshInterval) {
        clearInterval(roomListRefreshInterval);
        roomListRefreshInterval = null;
    }
    if (roomMembersRefreshInterval) {
        clearInterval(roomMembersRefreshInterval);
        roomMembersRefreshInterval = null;
    }
    if (userStatusCheckInterval) {
        clearInterval(userStatusCheckInterval);
        userStatusCheckInterval = null;
    }
}

// 重启消息刷新（当切换聊天室时）
function restartMessageRefresh() {
    if (messageRefreshInterval) {
        clearInterval(messageRefreshInterval);
    }
    
    if (currentRoom && isActivelyRefreshing) {
        // 记录活动时间并启动智能刷新
        recordUserActivity();
        startSmartMessageRefresh();
    }
}

// 重启成员刷新（当切换聊天室时）(新增函数)
function restartMembersRefresh() {
    // 清除现有的成员刷新定时器
    if (roomMembersRefreshInterval) {
        clearInterval(roomMembersRefreshInterval);
        roomMembersRefreshInterval = null;
    }
    
    // 如果有当前聊天室且正在活跃刷新，启动成员刷新
    if (currentRoom && isActivelyRefreshing) {
        roomMembersRefreshInterval = setInterval(async () => {
            try {
                await refreshRoomMembers();
                refreshFailCount = 0;
            } catch (error) {
                handleRefreshError('聊天室成员');
            }
        }, REFRESH_INTERVALS.ROOM_MEMBERS);
        
        // 初始化成员数
        if (currentRoom.member_count !== undefined) {
            lastMemberCount = currentRoom.member_count;
        }
    }
}

// 加载用户聊天室列表
async function loadUserRooms(silent = false) {
    try {
        const response = await fetch(`${API_BASE}/rooms?user_id=${currentUser.id}`);
        const data = await response.json();
        
        if (response.ok) {
            // 检查是否有新消息状态的变化
            const hasNewMessageChanges = checkForNewMessageChanges(data.rooms);
            // 检查是否有房间变化（包括成员数变化）
            const hasRoomChanges = checkForRoomChanges(data.rooms);
            
            // 如果是静默刷新且没有重要变化，则不更新界面
            if (silent && !hasNewMessageChanges && !hasRoomChanges) {
                // 但仍然更新状态记录
                updateRoomStates(data.rooms);
                return false; // 没有变化
            }
            
            lastRoomCount = data.rooms.length;
            displayRooms(data.rooms);
            
            // 检查是否有新消息并显示通知
            if (silent && hasNewMessageChanges) {
                showNewRoomMessageNotifications(data.rooms);
            }
            
            // 检查是否有成员变化并显示通知
            if (silent && hasRoomChanges) {
                showRoomChangeNotifications(data.rooms);
            }
            
            // 更新房间状态记录
            updateRoomStates(data.rooms);
            
            // 如果有总聊天室且当前没有选中聊天室，自动选择
            if (!currentRoom) {
                const mainRoom = data.rooms.find(room => room.is_main);
                if (mainRoom) {
                    selectRoom(mainRoom);
                }
            } else {
                // 检查当前选中的聊天室是否还存在
                const currentRoomExists = data.rooms.find(room => room.id === currentRoom.id);
                if (!currentRoomExists) {
                    // 当前聊天室已被删除，重置状态
                    resetChatInterface();
                    const mainRoom = data.rooms.find(room => room.is_main);
                    if (mainRoom) {
                        selectRoom(mainRoom);
                    }
                } else {
                    // 更新当前房间的成员数信息
                    const updatedCurrentRoom = data.rooms.find(room => room.id === currentRoom.id);
                    if (updatedCurrentRoom && updatedCurrentRoom.member_count !== currentRoom.member_count) {
                        currentRoom.member_count = updatedCurrentRoom.member_count;
                        // 如果当前在查看成员列表，刷新成员列表
                        const membersModal = document.getElementById('members-modal');
                        if (membersModal && membersModal.style.display === 'block') {
                            loadRoomMembers();
                        }
                    }
                }
            }
            
            return hasNewMessageChanges || hasRoomChanges; // 返回是否有变化
        } else if (!silent) {
            showMessage(data.error || '加载聊天室失败', 'error');
        }
    } catch (error) {
        if (!silent) {
            console.error('Load rooms error:', error);
            showMessage('网络错误', 'error');
        }
    }
    return false;
}

// 重置聊天界面
function resetChatInterface() {
    currentRoom = null;
    document.getElementById('current-room-name').textContent = '请选择聊天室';
    document.getElementById('messages-container').innerHTML = '<div class="no-room-selected">请从左侧选择一个聊天室开始聊天</div>';
    document.getElementById('members-btn').style.display = 'none';
    document.getElementById('invite-btn').style.display = 'none';
    document.getElementById('rename-btn').style.display = 'none';
    document.getElementById('delete-room-btn').style.display = 'none';
    document.getElementById('message-input-area').style.display = 'none';
    
    // 移除所有room-item的active类
    document.querySelectorAll('.room-item').forEach(item => {
        item.classList.remove('active');
    });
}

// 显示聊天室列表
function displayRooms(rooms) {
    const roomList = document.getElementById('room-list');
    roomList.innerHTML = '';
    
    // 对聊天室进行排序
    const sortedRooms = sortRooms(rooms);
    
    sortedRooms.forEach(room => {
        const roomItem = document.createElement('div');
        roomItem.className = 'room-item';
        roomItem.onclick = () => selectRoom(room);
        
        // 添加特殊样式
        if (room.is_pinned) {
            roomItem.classList.add('pinned');
        }
        if (room.has_unread) {
            roomItem.classList.add('unread');
        }
        
        const unreadDot = room.has_unread ? '<span class="unread-dot"></span>' : '';
        const pinnedIcon = room.is_pinned ? '<span class="pin-icon">📌</span>' : '';
        
        roomItem.innerHTML = `
            <div class="room-header">
                <strong>${room.name}</strong>
                ${pinnedIcon}
                ${unreadDot}
            </div>
            <div class="room-info">
                ${room.member_count} 成员 ${room.is_main ? '(总聊天室)' : ''}
            </div>
        `;
        
        // 如果不是总聊天室，添加右键菜单
        if (!room.is_main) {
            roomItem.oncontextmenu = (e) => {
                e.preventDefault();
                showRoomContextMenu(e, room);
            };
        }
        
        roomList.appendChild(roomItem);
    });
}

// 聊天室排序函数
function sortRooms(rooms) {
    return rooms.sort((a, b) => {
        // 1. 总聊天室总是在最前面
        if (a.is_main && !b.is_main) return -1;
        if (!a.is_main && b.is_main) return 1;
        
        // 2. 置顶的聊天室在总聊天室之后
        if (a.is_pinned && !b.is_pinned) return -1;
        if (!a.is_pinned && b.is_pinned) return 1;
        
        // 3. 有未读消息的聊天室在其他聊天室之前（但在总聊天室和置顶聊天室之后）
        if (!a.is_main && !b.is_main && !a.is_pinned && !b.is_pinned) {
            if (a.has_unread && !b.has_unread) return -1;
            if (!a.has_unread && b.has_unread) return 1;
        }
        
        // 4. 最后按名称排序
        return a.name.localeCompare(b.name);
    });
}

// 选择聊天室
async function selectRoom(room) {
    // 标记为用户操作，避免在切换房间时显示不必要的通知
    isUserAction = true;
    recordUserActivity();
    
    // 更新UI状态
    document.querySelectorAll('.room-item').forEach(item => {
        item.classList.remove('active');
    });
    
    // 找到对应的room-item并设为active
    const roomItems = document.querySelectorAll('.room-item');
    roomItems.forEach(item => {
        const roomNameElement = item.querySelector('strong');
        if (roomNameElement && roomNameElement.textContent === room.name) {
            item.classList.add('active');
            // 移除未读状态
            item.classList.remove('unread');
            const unreadDot = item.querySelector('.unread-dot');
            if (unreadDot) {
                unreadDot.remove();
            }
        }
    });
    
    currentRoom = room;
    document.getElementById('current-room-name').textContent = room.name;
    
    // 标记消息已读
    await markAsRead(room.id);
    
    // 显示/隐藏相关按钮
    document.getElementById('members-btn').style.display = 'inline-block';
    document.getElementById('message-input-area').style.display = 'block';
    
    // 总聊天室不显示邀请按钮
    const inviteBtn = document.getElementById('invite-btn');
    if (room.is_main) {
        inviteBtn.style.display = 'none';
    } else {
        inviteBtn.style.display = 'inline-block';
    }
    
    // 只有非总聊天室的房主才能重命名和删除
    const renameBtn = document.getElementById('rename-btn');
    const deleteBtn = document.getElementById('delete-room-btn');
    if (!room.is_main && room.owner_id === currentUser.id) {
        renameBtn.style.display = 'inline-block';
        deleteBtn.style.display = 'inline-block';
    } else {
        renameBtn.style.display = 'none';
        deleteBtn.style.display = 'none';
    }
    
    // 重启消息自动刷新
    restartMessageRefresh();
    
    // 重启成员刷新 (新增)
    restartMembersRefresh();
    
    // 立即刷新成员数 (立即获取准确的成员数)
    await refreshRoomMembers();
    
    // 加载消息
    await loadMessages();
}

// 标记消息已读
async function markAsRead(roomId) {
    try {
        await fetch(`${API_BASE}/mark_read`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                user_id: currentUser.id,
                room_id: roomId
            })
        });
    } catch (error) {
        console.error('Mark read error:', error);
    }
}

// 显示房间右键菜单
function showRoomContextMenu(event, room) {
    // 移除现有菜单
    const existingMenu = document.querySelector('.context-menu');
    if (existingMenu) {
        existingMenu.remove();
    }
    
    const menu = document.createElement('div');
    menu.className = 'context-menu';
    menu.style.left = event.pageX + 'px';
    menu.style.top = event.pageY + 'px';
    
    // 置顶选项
    const pinOption = document.createElement('div');
    pinOption.className = 'context-menu-item';
    pinOption.textContent = room.is_pinned ? '取消置顶' : '置顶';
    pinOption.addEventListener('click', () => {
        togglePinRoom(room.id);
        menu.remove();
    });
    
    menu.appendChild(pinOption);
    
    // 退出聊天室选项（仅对非房主且不是总聊天室显示）
    if (!room.is_main && room.owner_id !== currentUser.id) {
        const leaveOption = document.createElement('div');
        leaveOption.className = 'context-menu-item leave-room';
        leaveOption.textContent = '退出聊天室';
        leaveOption.style.color = '#ff4757';
        leaveOption.addEventListener('click', () => {
            leaveRoom(room);
            menu.remove();
        });
        
        menu.appendChild(leaveOption);
    }
    
    document.body.appendChild(menu);
    
    // 点击其他地方关闭菜单
    const closeMenu = (e) => {
        if (!menu.contains(e.target)) {
            menu.remove();
            document.removeEventListener('click', closeMenu);
        }
    };
    
    setTimeout(() => {
        document.addEventListener('click', closeMenu);
    }, 0);
}

// 切换房间置顶状态
async function togglePinRoom(roomId) {
    try {
        const response = await fetch(`${API_BASE}/toggle_pin_room`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                user_id: currentUser.id,
                room_id: roomId
            })
        });
        
        const data = await response.json();
        
        if (response.ok) {
            showMessage(data.message || '操作成功', 'success');
            // 刷新房间列表
            await loadUserRooms();
        } else {
            showMessage(data.error || '操作失败', 'error');
        }
    } catch (error) {
        console.error('Toggle pin error:', error);
        showMessage('网络错误', 'error');
    }
}

// 退出聊天室
async function leaveRoom(room) {
    // 确认对话框
    if (!confirm(`确定要退出聊天室 "${room.name}" 吗？\n\n退出后将无法查看该聊天室的消息，需要重新被邀请才能加入。`)) {
        return;
    }
    
    try {
        const response = await fetch(`${API_BASE}/leave_room`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                user_id: currentUser.id,
                room_id: room.id
            })
        });
        
        const data = await response.json();
        
        if (response.ok) {
            showMessage(data.message || '成功退出聊天室', 'success');
            
            // 如果当前正在查看被退出的聊天室，则重置界面
            if (currentRoom && currentRoom.id === room.id) {
                resetChatInterface();
            }
            
            // 刷新房间列表
            await loadUserRooms();
        } else {
            showMessage(data.error || '退出聊天室失败', 'error');
        }
    } catch (error) {
        console.error('Leave room error:', error);
        showMessage('网络错误，退出聊天室失败', 'error');
    }
}

// 加载消息
async function loadMessages(silent = false) {
    if (!currentRoom) return false;
    
    try {
        const response = await fetch(`${API_BASE}/messages?room_id=${currentRoom.id}&user_id=${currentUser.id}`);
        const data = await response.json();
        
        if (response.ok) {
            // 检查消息数量是否有变化
            if (silent && data.messages.length === lastMessageCount) {
                return false; // 没有变化，不更新界面
            }
            
            // 检查是否有新消息
            const hasNewMessages = data.messages.length > lastMessageCount;
            
            // 只有在不是用户主动操作的情况下才更新消息计数
            if (!isUserAction) {
                lastMessageCount = data.messages.length;
            }
            
            displayMessages(data.messages, hasNewMessages && silent);
            
            // 改进的新消息通知逻辑
            if (hasNewMessages && silent && shouldShowNotification()) {
                showNewMessageNotification();
            }
            
            // 重置用户操作标记
            if (isUserAction) {
                isUserAction = false;
                lastMessageCount = data.messages.length; // 更新计数
            }
            
            return hasNewMessages;
        } else if (!silent) {
            showMessage(data.error || '加载消息失败', 'error');
        }
    } catch (error) {
        if (!silent) {
            console.error('Load messages error:', error);
            showMessage('网络错误', 'error');
        }
    }
    return false;
}

// 判断是否应该显示新消息通知
function shouldShowNotification() {
    const now = Date.now();
    
    // 如果页面隐藏，不显示通知（浏览器会处理）
    if (document.hidden) return false;
    
    // 如果刚刚有用户操作（3秒内），不显示通知
    if (now - lastUserAction < 3000) return false;
    
    // 如果是用户主动操作，不显示通知
    if (isUserAction) return false;
    
    return true;
}

// 显示新消息通知
function showNewMessageNotification() {
    // 双重检查
    if (!shouldShowNotification()) return;
    
    // 防止重复通知（如果已有通知正在显示）
    const existingNotification = document.querySelector('.new-message-notification');
    if (existingNotification) return;
    
    // 创建临时通知元素
    const notification = document.createElement('div');
    notification.className = 'new-message-notification';
    notification.textContent = '💬 收到新消息';
    notification.style.cssText = `
        position: fixed;
        top: 20px;
        right: 20px;
        background: #4CAF50;
        color: white;
        padding: 10px 20px;
        border-radius: 5px;
        z-index: 1000;
        animation: slideInNotification 0.3s ease-out;
        box-shadow: 0 2px 10px rgba(0,0,0,0.2);
        font-size: 14px;
        cursor: pointer;
    `;
    
    // 点击通知可以关闭
    notification.onclick = () => {
        notification.remove();
    };
    
    document.body.appendChild(notification);
    
    // 2秒后自动移除（缩短时间）
    setTimeout(() => {
        if (notification.parentNode) {
            notification.style.animation = 'slideOutNotification 0.3s ease-in';
            setTimeout(() => {
                if (notification.parentNode) {
                    notification.parentNode.removeChild(notification);
                }
            }, 300);
        }
    }, 2000);
}

// 显示消息
function displayMessages(messages, isAutoRefresh = false) {
    const container = document.getElementById('messages-container');
    
    // 保存当前滚动位置
    const isScrolledToBottom = container.scrollHeight - container.clientHeight <= container.scrollTop + 1;
    
    container.innerHTML = '';
    
    messages.forEach(message => {
        if (message.revoked) return; // 跳过已撤回的消息
        
        const messageDiv = document.createElement('div');
        messageDiv.className = `message-item ${message.user_id === currentUser.id ? 'own' : 'other'}`;
        
        // 如果是自动刷新的新消息，添加动画效果
        if (isAutoRefresh) {
            messageDiv.style.animation = 'slideInMessage 0.3s ease-out';
        }
        
        const canRevoke = message.user_id === currentUser.id && 
                         (new Date() - new Date(message.created_at)) < 120000; // 2分钟内
        
        let fileContent = '';
        // 文件上传功能已禁用，但显示历史文件消息
        if (message.message_type === 'image' && message.file_path) {
            fileContent = `
                <div class="message-file" style="color: #999; font-style: italic;">
                    📷 [图片文件 - 文件上传功能已禁用]
                </div>
            `;
        } else if (message.message_type === 'file' && message.file_path) {
            fileContent = `
                <div class="message-file" style="color: #999; font-style: italic;">
                    📎 [${message.file_name || '文件'} - 文件上传功能已禁用]
                </div>
            `;
        }
        
        messageDiv.innerHTML = `
            <div class="message-header">
                <span>${message.author}</span>
                <span>${formatTime(message.created_at)}</span>
            </div>
            <div class="message-content">${message.content}</div>
            ${fileContent}
            ${canRevoke ? `
                <div class="message-actions">
                    <button class="revoke-btn" onclick="revokeMessage(${message.id})">撤回</button>
                </div>
            ` : ''}
        `;
        
        container.appendChild(messageDiv);
    });
    
    // 如果之前滚动到底部或者是自动刷新，则滚动到底部
    if (isScrolledToBottom || isAutoRefresh) {
        container.scrollTop = container.scrollHeight;
    }
}

// 格式化时间
function formatTime(timeString) {
    const date = new Date(timeString);
    
    // 如果时间无效，返回空字符串
    if (isNaN(date.getTime())) {
        return '';
    }
    
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const messageDate = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    
    // 如果是今天，只显示时间
    if (messageDate.getTime() === today.getTime()) {
        return date.toLocaleTimeString('zh-CN', { 
            hour: '2-digit', 
            minute: '2-digit',
            second: '2-digit'
        });
    } 
    // 如果是昨天
    else if (messageDate.getTime() === today.getTime() - 24 * 60 * 60 * 1000) {
        return '昨天 ' + date.toLocaleTimeString('zh-CN', { 
            hour: '2-digit', 
            minute: '2-digit' 
        });
    }
    // 其他日期显示月日和时间
    else {
        return date.toLocaleDateString('zh-CN', {
            month: '2-digit',
            day: '2-digit'
        }) + ' ' + date.toLocaleTimeString('zh-CN', { 
            hour: '2-digit', 
            minute: '2-digit' 
        });
    }
}

// 发送消息（仅文本）
async function sendMessage(event) {
    event.preventDefault();
    
    if (!currentRoom) return;
    
    const messageInput = document.getElementById('message-input');
    const content = messageInput.value.trim();
    
    if (!content) {
        showMessage('请输入消息内容', 'error');
        return;
    }
    
    const data = {
        user_id: currentUser.id,
        room_id: currentRoom.id,
        content: content,
        message_type: 'text'
    };
    
    try {
        const response = await fetch(`${API_BASE}/send_message`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(data)
        });
        
        const result = await response.json();
        
        if (response.ok) {
            messageInput.value = '';
            
            // 标记为用户操作，避免显示"收到新消息"提示
            isUserAction = true;
            
            // 记录用户活动
            recordUserActivity();
            
            // 立即刷新消息，不等待定时器
            await loadMessages();
        } else {
            showMessage(result.error || '发送失败', 'error');
        }
    } catch (error) {
        console.error('Send message error:', error);
        showMessage('网络错误', 'error');
    }
}

// 撤回消息
async function revokeMessage(messageId) {
    try {
        const response = await fetch(`${API_BASE}/revoke_message`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                message_id: messageId,
                user_id: currentUser.id
            })
        });
        
        const data = await response.json();
        
        if (response.ok) {
            // 标记为用户操作，避免显示"收到新消息"提示
            isUserAction = true;
            
            // 立即刷新消息，不等待定时器
            await loadMessages();
        } else {
            showMessage(data.error || '撤回失败', 'error');
        }
    } catch (error) {
        console.error('Revoke message error:', error);
        showMessage('网络错误', 'error');
    }
}

// 处理文件选择（已禁用）
function handleFileSelect(event) {
    showMessage('文件上传功能已禁用', 'error');
    event.target.value = ''; // 清空文件选择
}

// 清除文件选择（已禁用）
function clearFileSelection() {
    const fileInput = document.getElementById('file-input');
    if (fileInput) fileInput.value = '';
    const preview = document.getElementById('file-preview');
    if (preview) preview.style.display = 'none';
}

// 格式化文件大小（保留以防其他地方使用）
function formatFileSize(bytes) {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

// 插入表情
function insertEmoji(emoji) {
    const messageInput = document.getElementById('message-input');
    messageInput.value += emoji;
    messageInput.focus();
}

// 显示创建聊天室模态框
function showCreateRoomModal() {
    document.getElementById('create-room-modal').style.display = 'block';
}

// 创建聊天室
async function createRoom(event) {
    event.preventDefault();
    
    const roomName = document.getElementById('room-name').value.trim();
    
    if (!roomName) {
        showMessage('请输入聊天室名称', 'error');
        return;
    }
    
    try {
        const response = await fetch(`${API_BASE}/create_room`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                room_name: roomName,
                user_id: currentUser.id
            })
        });
        
        const data = await response.json();
        
        if (response.ok) {
            closeModal('create-room-modal');
            document.getElementById('room-name').value = '';
            // 立即刷新聊天室列表，不等待定时器
            await loadUserRooms();
            showMessage('聊天室创建成功', 'success');
        } else {
            showMessage(data.error || '创建失败', 'error');
        }
    } catch (error) {
        console.error('Create room error:', error);
        showMessage('网络错误', 'error');
    }
}

// 显示邀请模态框
async function showInviteModal() {
    if (!currentRoom) return;
    document.getElementById('invite-modal').style.display = 'block';
    
    // 加载可邀请用户列表
    await loadAvailableUsers();
}

// 加载可邀请用户列表
async function loadAvailableUsers() {
    try {
        const response = await fetch(`${API_BASE}/available_users?room_id=${currentRoom.id}`);
        const data = await response.json();
        
        if (response.ok) {
            displayAvailableUsers(data.users);
        } else {
            console.error('Load available users error:', data.error);
        }
    } catch (error) {
        console.error('Load available users error:', error);
    }
}

// 显示可邀请用户列表
function displayAvailableUsers(users) {
    const container = document.getElementById('available-users-list');
    container.innerHTML = '';
    
    if (users.length === 0) {
        container.innerHTML = '<div class="no-users">暂无可邀请的用户</div>';
        return;
    }
    
    users.forEach(user => {
        const userItem = document.createElement('div');
        userItem.className = 'available-user-item';
        userItem.innerHTML = `
            <div class="available-user-info">
                <div class="available-user-name">${user.username}</div>
                <div class="available-user-status">注册于 ${user.created_at}</div>
            </div>
            <button class="invite-user-btn" onclick="inviteUser('${user.username}')">邀请</button>
        `;
        container.appendChild(userItem);
    });
}

// 搜索用户
function filterAvailableUsers() {
    const searchTerm = document.getElementById('member-search').value.toLowerCase();
    const userItems = document.querySelectorAll('.available-user-item');
    
    userItems.forEach(item => {
        const username = item.querySelector('.available-user-name').textContent.toLowerCase();
        if (username.includes(searchTerm)) {
            item.style.display = 'flex';
        } else {
            item.style.display = 'none';
        }
    });
}

// 快速邀请用户
async function inviteUser(username) {
    try {
        const response = await fetch(`${API_BASE}/send_invitation`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                sender_id: currentUser.id,
                receiver_username: username,
                room_id: currentRoom.id
            })
        });
        
        const data = await response.json();
        
        if (response.ok) {
            showMessage(`邀请 ${username} 成功`, 'success');
            // 重新加载可邀请用户列表
            await loadAvailableUsers();
        } else {
            showMessage(data.error || '发送邀请失败', 'error');
        }
    } catch (error) {
        console.error('Invite user error:', error);
        showMessage('网络错误', 'error');
    }
}

// 发送邀请
async function sendInvitation(event) {
    event.preventDefault();
    
    const username = document.getElementById('invite-username').value.trim();
    
    if (!username) {
        showMessage('请输入用户名', 'error');
        return;
    }
    
    try {
        const response = await fetch(`${API_BASE}/send_invitation`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                sender_id: currentUser.id,
                receiver_username: username,
                room_id: currentRoom.id
            })
        });
        
        const data = await response.json();
        
        if (response.ok) {
            closeModal('invite-modal');
            document.getElementById('invite-username').value = '';
            showMessage('邀请发送成功', 'success');
        } else {
            showMessage(data.error || '发送邀请失败', 'error');
        }
    } catch (error) {
        console.error('Send invitation error:', error);
        showMessage('网络错误', 'error');
    }
}

// 加载邀请列表
async function loadInvitations(silent = false) {
    try {
        const response = await fetch(`${API_BASE}/invitations?user_id=${currentUser.id}`);
        const data = await response.json();
        
        if (response.ok) {
            // 检查邀请数量是否有变化
            if (silent && data.invitations.length === lastInvitationCount) {
                return; // 没有变化，不更新界面
            }
            
            lastInvitationCount = data.invitations.length;
            displayInvitations(data.invitations);
        } else if (!silent) {
            console.error('Load invitations error:', response.status);
        }
    } catch (error) {
        if (!silent) {
            console.error('Load invitations error:', error);
        }
    }
}

// 显示邀请列表
function displayInvitations(invitations) {
    const invitationList = document.getElementById('invitation-list');
    invitationList.innerHTML = '';
    
    if (invitations.length === 0) {
        invitationList.innerHTML = '<div style="text-align: center; color: #666; font-size: 12px; padding: 10px;">暂无邀请</div>';
        return;
    }
    
    invitations.forEach(invitation => {
        const invitationDiv = document.createElement('div');
        invitationDiv.className = 'invitation-item';
        
        // 添加新邀请的动画效果
        invitationDiv.style.animation = 'slideInInvitation 0.3s ease-out';
        
        invitationDiv.innerHTML = `
            <div><strong>${invitation.sender_name}</strong> 邀请您加入</div>
            <div><strong>${invitation.room_name}</strong></div>
            <div class="invitation-actions">
                <button onclick="handleInvitation(${invitation.id}, 'accept')" class="btn btn-small btn-primary">接受</button>
                <button onclick="handleInvitation(${invitation.id}, 'reject')" class="btn btn-small btn-secondary">拒绝</button>
            </div>
        `;
        
        invitationList.appendChild(invitationDiv);
    });
}

// 处理邀请
async function handleInvitation(invitationId, action) {
    try {
        const response = await fetch(`${API_BASE}/handle_invitation`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                invitation_id: invitationId,
                user_id: currentUser.id,
                action: action
            })
        });
        
        const data = await response.json();
        
        if (response.ok) {
            // 标记为用户操作
            isUserAction = true;
            
            // 立即刷新邀请列表和聊天室列表，不等待定时器
            await loadInvitations();
            if (action === 'accept') {
                await loadUserRooms();
            }
            showMessage(data.message, 'success');
        } else {
            showMessage(data.error || '操作失败', 'error');
        }
    } catch (error) {
        console.error('Handle invitation error:', error);
        showMessage('网络错误', 'error');
    }
}

// 显示成员列表模态框
async function showMembersModal() {
    if (!currentRoom) return;
    
    try {
        const response = await fetch(`${API_BASE}/room_members?room_id=${currentRoom.id}&user_id=${currentUser.id}`);
        const data = await response.json();
        
        if (response.ok) {
            displayMembers(data.members, data.room);
            document.getElementById('members-modal').style.display = 'block';
        } else {
            showMessage(data.error || '获取成员列表失败', 'error');
        }
    } catch (error) {
        console.error('Load members error:', error);
        showMessage('网络错误', 'error');
    }
}

// 加载聊天室成员（用于刷新）
async function loadRoomMembers(roomId = null) {
    const targetRoomId = roomId || (currentRoom ? currentRoom.id : null);
    if (!targetRoomId) return;
    
    try {
        const response = await fetch(`${API_BASE}/room_members?room_id=${targetRoomId}&user_id=${currentUser.id}`);
        const data = await response.json();
        
        if (response.ok) {
            // 只有在当前显示该聊天室时才更新成员列表显示
            if (currentRoom && currentRoom.id === targetRoomId) {
                displayMembers(data.members, data.room);
                console.log(`成员列表已更新，当前成员数: ${data.members.length}`);
            }
        } else {
            console.error('Load room members error:', data.error);
        }
    } catch (error) {
        console.error('Load room members error:', error);
    }
}

// 显示成员列表
function displayMembers(members, room) {
    const membersList = document.getElementById('members-list');
    membersList.innerHTML = '';
    
    members.forEach(member => {
        const memberDiv = document.createElement('div');
        memberDiv.className = 'member-item';
        
        const isOwner = member.id === room.owner_id;
        const canKick = room.owner_id === currentUser.id && member.id !== currentUser.id && !room.is_main;
        
        memberDiv.innerHTML = `
            <div>
                <strong>${member.username}</strong>
                ${isOwner ? ' (房主)' : ''}
            </div>
            ${canKick ? `
                <button onclick="kickMember(${member.id})" class="btn btn-small btn-danger">踢出</button>
            ` : ''}
        `;
        
        membersList.appendChild(memberDiv);
    });
}

// 踢出成员
async function kickMember(memberId) {
    if (!confirm('确定要踢出该成员吗？')) return;
    
    try {
        const response = await fetch(`${API_BASE}/kick_member`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                room_id: currentRoom.id,
                kicker_id: currentUser.id,
                member_id: memberId
            })
        });
        
        const data = await response.json();
        
        if (response.ok) {
            showMessage(data.message, 'success');
            showMembersModal(); // 重新加载成员列表
        } else {
            showMessage(data.error || '踢出失败', 'error');
        }
    } catch (error) {
        console.error('Kick member error:', error);
        showMessage('网络错误', 'error');
    }
}

// 显示重命名模态框
function showRenameModal() {
    if (!currentRoom || currentRoom.is_main) return;
    
    document.getElementById('new-room-name').value = currentRoom.name;
    document.getElementById('rename-modal').style.display = 'block';
}

// 重命名聊天室
async function renameRoom(event) {
    event.preventDefault();
    
    const newName = document.getElementById('new-room-name').value.trim();
    
    if (!newName) {
        showMessage('请输入新名称', 'error');
        return;
    }
    
    try {
        const response = await fetch(`${API_BASE}/update_room_name`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                room_id: currentRoom.id,
                user_id: currentUser.id,
                new_name: newName
            })
        });
        
        const data = await response.json();
        
        if (response.ok) {
            closeModal('rename-modal');
            currentRoom.name = newName;
            document.getElementById('current-room-name').textContent = newName;
            await loadUserRooms(); // 重新加载聊天室列表
            showMessage(data.message, 'success');
        } else {
            showMessage(data.error || '重命名失败', 'error');
        }
    } catch (error) {
        console.error('Rename room error:', error);
        showMessage('网络错误', 'error');
    }
}

// 显示删除聊天室模态框
function showDeleteRoomModal() {
    if (!currentRoom || currentRoom.is_main) return;
    document.getElementById('delete-room-modal').style.display = 'block';
}

// 删除聊天室
async function deleteRoom() {
    if (!currentRoom || currentRoom.is_main) return;
    
    try {
        const response = await fetch(`${API_BASE}/delete_room`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                room_id: currentRoom.id,
                user_id: currentUser.id
            })
        });
        
        const data = await response.json();
        
        if (response.ok) {
            closeModal('delete-room-modal');
            showMessage(data.message, 'success');
            
            // 重置界面状态
            resetChatInterface();
            
            // 立即刷新聊天室列表，不等待定时器
            await loadUserRooms();
        } else {
            showMessage(data.error || '删除失败', 'error');
        }
    } catch (error) {
        console.error('Delete room error:', error);
        showMessage('网络错误', 'error');
    }
}

// 显示注销账户模态框
function showDeleteAccountModal() {
    document.getElementById('delete-account-modal').style.display = 'block';
}

// 注销账户
async function deleteAccount(event) {
    event.preventDefault();
    
    const password = document.getElementById('delete-password').value.trim();
    
    if (!password) {
        showMessage('请输入密码', 'error');
        return;
    }
    
    if (!confirm('您确定要注销账户吗？此操作不可恢复！')) {
        return;
    }
    
    try {
        const response = await fetch(`${API_BASE}/delete_account`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                user_id: currentUser.id,
                password: password
            })
        });
        
        const data = await response.json();
        
        if (response.ok) {
            alert('账户注销成功，感谢您的使用！');
            logout(); // 退出登录
        } else {
            showMessage(data.error || '注销失败', 'error');
        }
    } catch (error) {
        console.error('Delete account error:', error);
        showMessage('网络错误', 'error');
    }
}

// 关闭模态框
function closeModal(modalId) {
    document.getElementById(modalId).style.display = 'none';
}

// 点击模态框外部关闭
window.onclick = function(event) {
    const modals = document.querySelectorAll('.modal');
    modals.forEach(modal => {
        if (event.target === modal) {
            modal.style.display = 'none';
        }
    });
}

// 更新房间状态记录
function updateRoomStates(rooms) {
    // 清除并更新房间状态
    lastRoomStates.clear();
    
    for (const room of rooms) {
        lastRoomStates.set(room.id, {
            has_unread: room.has_unread,
            latest_message_time: room.latest_message_time,
            name: room.name,
            member_count: room.member_count
        });
    }
}

// 检查聊天室新消息变化
function checkForNewMessageChanges(newRooms) {
    if (!lastRoomStates || lastRoomStates.size === 0) {
        return false; // 第一次加载，不算变化
    }
    
    for (const room of newRooms) {
        const lastState = lastRoomStates.get(room.id);
        if (lastState) {
            // 检查是否有新的未读消息
            if (room.has_unread && !lastState.has_unread) {
                console.log(`聊天室 ${room.name} 有新消息 (未读状态变化)`);
                return true;
            }
            
            // 检查最新消息时间是否更新 (只对当前未选中的房间检查)
            if (room.latest_message_time && lastState.latest_message_time && 
                room.latest_message_time > lastState.latest_message_time &&
                (!currentRoom || currentRoom.id !== room.id)) {
                console.log(`聊天室 ${room.name} 有新消息 (时间更新)`);
                return true;
            }
        } else {
            // 新的聊天室
            if (room.has_unread) {
                console.log(`新聊天室 ${room.name} 有未读消息`);
                return true;
            }
        }
    }
    
    return false;
}

// 检查聊天室变化（包括成员数变化）
function checkForRoomChanges(newRooms) {
    if (!lastRoomStates || lastRoomStates.size === 0) {
        return false; // 第一次加载，不算变化
    }
    
    for (const room of newRooms) {
        const lastState = lastRoomStates.get(room.id);
        if (lastState) {
            // 检查成员数是否变化
            if (room.member_count !== lastState.member_count) {
                console.log(`聊天室 ${room.name} 成员数变化: ${lastState.member_count} -> ${room.member_count}`);
                return true;
            }
            
            // 检查房间名称是否变化
            if (room.name !== lastState.name) {
                console.log(`聊天室名称变化: ${lastState.name} -> ${room.name}`);
                return true;
            }
        } else {
            // 新的聊天室
            console.log(`新聊天室: ${room.name}`);
            return true;
        }
    }
    
    // 检查是否有聊天室被删除
    const newRoomIds = new Set(newRooms.map(room => room.id));
    for (const [roomId, lastState] of lastRoomStates) {
        if (!newRoomIds.has(roomId)) {
            console.log(`聊天室 ${lastState.name} 已被删除`);
            return true;
        }
    }
    
    return false;
}

// 显示新聊天室消息通知
function showNewRoomMessageNotifications(newRooms) {
    if (!lastRoomStates || lastRoomStates.size === 0) {
        return;
    }
    
    const newMessageRooms = [];
    
    for (const room of newRooms) {
        const lastState = lastRoomStates.get(room.id);
        if (lastState) {
            // 只对非当前聊天室的新未读消息进行通知
            if (room.has_unread && !lastState.has_unread && 
                (!currentRoom || currentRoom.id !== room.id)) {
                newMessageRooms.push(room.name);
            }
        } else if (room.has_unread && (!currentRoom || currentRoom.id !== room.id)) {
            // 新聊天室有未读消息
            newMessageRooms.push(room.name);
        }
    }
    
    if (newMessageRooms.length > 0) {
        const roomNames = newMessageRooms.slice(0, 3).join('、'); // 最多显示3个房间名
        const extraCount = newMessageRooms.length > 3 ? `等${newMessageRooms.length}个聊天室` : '';
        const message = `${roomNames}${extraCount} 有新消息`;
        
        showMessage(message, 'info');
        
        // 如果有浏览器通知权限，显示桌面通知
        if (Notification && Notification.permission === 'granted') {
            new Notification(`聊天室新消息`, {
                body: message,
                icon: '/favicon.ico',
                tag: 'chat-notification' // 避免重复通知
            });
        }
    }
}

// 显示聊天室变化通知（成员数等）
function showRoomChangeNotifications(newRooms) {
    if (!lastRoomStates || lastRoomStates.size === 0) {
        return;
    }
    
    const memberChanges = [];
    
    for (const room of newRooms) {
        const lastState = lastRoomStates.get(room.id);
        if (lastState && room.member_count !== lastState.member_count) {
            const change = room.member_count > lastState.member_count ? '加入' : '离开';
            const diff = Math.abs(room.member_count - lastState.member_count);
            memberChanges.push({
                roomId: room.id,
                roomName: room.name,
                message: `${room.name} 有${diff}人${change}`
            });
            
            // 如果正在查看该聊天室，立即更新成员列表
            if (currentRoomId === room.id) {
                loadRoomMembers(room.id);
                console.log(`检测到聊天室 ${room.name} 成员变化，立即更新成员列表`);
            }
        }
    }
    
    if (memberChanges.length > 0 && memberChanges.length <= 3) {
        // 只有在变化不太多时才显示通知，避免干扰
        const message = memberChanges.map(c => c.message).join('，');
        showMessage(message, 'info');
        console.log('成员变化通知:', message);
    }
}

// 强制刷新当前聊天室的成员数显示
function updateCurrentRoomMemberCount() {
    if (!currentRoomId) return;
    
    const roomItems = document.querySelectorAll('.room-item');
    roomItems.forEach(item => {
        if (item.dataset.roomId === currentRoomId) {
            // 重新加载该聊天室的信息以获取最新成员数
            fetch(`/api/rooms/${currentRoomId}/members`)
                .then(response => response.json())
                .then(data => {
                    if (data.success) {
                        const memberCountSpan = item.querySelector('.member-count');
                        if (memberCountSpan) {
                            memberCountSpan.textContent = `${data.members.length}人`;
                        }
                        console.log(`更新聊天室 ${currentRoomId} 成员数: ${data.members.length}人`);
                    }
                })
                .catch(error => {
                    console.error('更新成员数失败:', error);
                });
        }
    });
}

// 请求通知权限
function requestNotificationPermission() {
    if (Notification && Notification.permission === 'default') {
        Notification.requestPermission().then(permission => {
            if (permission === 'granted') {
                console.log('通知权限已获得');
            }
        });
    }
}

// 刷新当前聊天室成员 (新增函数)
async function refreshRoomMembers() {
    if (!currentRoom || !currentRoom.id) {
        return;
    }
    
    try {
        const response = await fetch(`${API_BASE}/room_members?room_id=${currentRoom.id}&user_id=${currentUser.id}`);
        if (response.ok) {
            const data = await response.json();
            const members = data.members || [];
            
            // 检查成员数是否有变化
            if (lastMemberCount !== members.length) {
                console.log(`聊天室成员数变化: ${lastMemberCount} → ${members.length}`);
                
                // 显示成员变化通知（使用变化前的值进行比较）
                const isIncrease = members.length > lastMemberCount;
                showNotification(`聊天室成员${isIncrease ? '增加' : '减少'}，当前${members.length}人`, 'info');
                
                // 更新记录的成员数
                lastMemberCount = members.length;
                
                // 立即更新UI中的成员列表
                updateMembersList(members);
                
                // 如果成员页面正在显示，立即刷新成员列表
                const membersSection = document.getElementById('members-section');
                if (membersSection && membersSection.style.display !== 'none') {
                    loadRoomMembers(currentRoom.id);
                }
                
                // 成员变化时触发超快速刷新
                recordUserActivity();
            }
            
            // 无论是否有变化，都更新成员数显示（防止UI不同步）
            const roomTitle = document.querySelector('.chat-header h2');
            if (roomTitle && currentRoom) {
                roomTitle.textContent = `${currentRoom.name} (${members.length}人)`;
            }
        }
    } catch (error) {
        console.error('刷新聊天室成员失败:', error);
    }
}

// 更新成员列表UI (新增函数)
function updateMembersList(members) {
    // 更新聊天室标题中的成员数
    const roomTitle = document.querySelector('.chat-header h2');
    if (roomTitle && currentRoom) {
        const memberCount = members.length;
        roomTitle.textContent = `${currentRoom.name} (${memberCount}人)`;
    }
    
    // 如果在成员管理页面，更新成员列表
    const membersList = document.getElementById('members-list');
    if (membersList && membersList.children.length > 0) {
        // 重新加载成员列表以保持同步
        loadRoomMembers(currentRoom.id);
    }
}

// 检查用户状态（是否被删除）
async function checkUserStatus() {
    if (!currentUser || !currentUser.id) {
        return;
    }
    
    try {
        const response = await fetch(`${API_BASE}/user/status?user_id=${currentUser.id}`);
        const data = await response.json();
        
        if (!response.ok || !data.exists) {
            // 用户被删除，显示提示并注销
            showUserDeletedModal();
            return;
        }
    } catch (error) {
        console.error('检查用户状态失败:', error);
    }
}

// 显示用户被删除的提示框
function showUserDeletedModal() {
    // 创建模态框
    const modal = document.createElement('div');
    modal.className = 'modal';
    modal.style.cssText = `
        position: fixed;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        background-color: rgba(0, 0, 0, 0.5);
        display: flex;
        justify-content: center;
        align-items: center;
        z-index: 10000;
    `;
    
    const modalContent = document.createElement('div');
    modalContent.style.cssText = `
        background: white;
        padding: 30px;
        border-radius: 10px;
        text-align: center;
        box-shadow: 0 4px 20px rgba(0, 0, 0, 0.3);
        max-width: 400px;
        width: 90%;
    `;
    
    modalContent.innerHTML = `
        <h3 style="color: #e74c3c; margin-bottom: 20px;">账户已被删除</h3>
        <p style="margin-bottom: 20px; color: #333;">你被管理员删除了，即将返回登录页面。</p>
        <button id="confirm-delete" style="
            background-color: #e74c3c;
            color: white;
            border: none;
            padding: 10px 20px;
            border-radius: 5px;
            cursor: pointer;
            font-size: 16px;
        ">确定</button>
    `;
    
    modal.appendChild(modalContent);
    document.body.appendChild(modal);
    
    // 点击确定按钮处理
    document.getElementById('confirm-delete').onclick = function() {
        document.body.removeChild(modal);
        logout(); // 注销并返回登录页面
    };
    
    // 3秒后自动注销
    setTimeout(() => {
        if (document.body.contains(modal)) {
            document.body.removeChild(modal);
            logout();
        }
    }, 3000);
}

// 初始化时请求通知权限
document.addEventListener('DOMContentLoaded', function() {
    requestNotificationPermission();
});
