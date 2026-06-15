const STORAGE_KEY = 'opencode_auth';
const HOST = 'http://100.73.65.92:4096';

function getStoredAuth() {
  return wx.getStorageSync(STORAGE_KEY);
}

function storeAuth(username, password) {
  wx.setStorageSync(STORAGE_KEY, { username, password });
}

function removeAuth() {
  wx.removeStorageSync(STORAGE_KEY);
}

function buildWebUrl(username, password) {
  const encodedUsername = encodeURIComponent(username);
  const encodedPassword = encodeURIComponent(password);
  return `http://${encodedUsername}:${encodedPassword}@100.73.65.92:4096`;
}

Page({
  data: {
    showWeb: false,
    webUrl: '',
    host: HOST,
    username: '',
    password: ''
  },

  onLoad() {
    this.loadStoredAuth();
  },

  loadStoredAuth() {
    const auth = getStoredAuth();
    if (auth && auth.username && auth.password) {
      this.launchWeb(auth.username, auth.password);
    }
  },

  onUsernameInput(e) {
    this.setData({ username: e.detail.value });
  },

  onPasswordInput(e) {
    this.setData({ password: e.detail.value });
  },

  onLogin() {
    const { username, password } = this.data;
    if (!username || !password) {
      wx.showToast({ title: '请输入用户名和密码', icon: 'none' });
      return;
    }
    storeAuth(username, password);
    this.launchWeb(username, password);
  },

  launchWeb(username, password) {
    const webUrl = buildWebUrl(username, password);
    this.setData({ showWeb: true, webUrl });
  },

  onLogout() {
    removeAuth();
    this.setData({ showWeb: false, username: '', password: '' });
  }
});
