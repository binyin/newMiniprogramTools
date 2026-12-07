# 百度智能云 - 短语音识别

## R0 仅支持实时语音 功能
AppID:  123230770
	
API Key: ABhn7sDqhrAWnFxIjkwgxd6l

Secret Key: atx3LetU4EipUctT5EgBCKyxTnF58Dgi


## T0 支持实时语音,短语音识别极速版 短语音识别 3个功能
AppID:  123230683 
	
API Key: GTAEVWDp5h7ipAgWDk8HOZz7

Secret Key: J4lGvkkXct02uZsXfQDNQpxgiQew0M8J
## 需求
个人创业者，免费起步，考虑兼容性。优先在前端直接调用R0实时语音，这个应该只开通了实时语音，安全性高，用完就不可用，所以云函数getAuth() 返回在前端使用，提高用户体验。T0作为备用，T0包含的资源多，在云函数代理里调用，key等关键信息存在云函数配置里。等有稳定客源，验证可用，我再重构使用微信同声传译，这个需要营业执照。认证300.

## todo list
1. getAuth 修改返回 R0 AppID, API key, Secret Key. key等存储在配置里，不存数据库。
2. 修改asr-proxy 不用硅基流动，使用百度云的ASR。优先使用极速版。返回额度用完才用普通版本。这里注意生成故事内容还是用硅基流动的接口。
