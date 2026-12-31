/* 升级配置：GitHub 维护版本清单 releases/version.json 与 Release 资产；
 * APK 下载只走 GitHub 镜像站，不走 github.com 直链。
 * 发布新版本：改 android/app/build.gradle 版本号 → 提交 → git tag vX.Y.Z && git push --tags
 * GitHub Actions 自动签名构建、生成 version.json 并发布 Release。
 */
window.UPDATER_CONFIG = {
  appVersion: '2.15.29',
  githubRepo: 'OblivionCH/yunyu-signin',
  /* 占位符：{repo} {version} {tag} {file}；应用内会先测速再挑最快的可用镜像 */
  mirrors: [
    { name: 'gh-proxy 镜像', url: 'https://gh-proxy.com/https://github.com/{repo}/releases/download/v{version}/{file}' },
    { name: 'ghproxy 镜像', url: 'https://ghproxy.net/https://github.com/{repo}/releases/download/v{version}/{file}' },
    { name: 'gh-proxy.cn 镜像', url: 'https://gh-proxy.cn/https://github.com/{repo}/releases/download/v{version}/{file}' },
    { name: 'CDN 镜像', url: 'https://cdn.gh-proxy.com/https://github.com/{repo}/releases/download/v{version}/{file}' },
    { name: 'gh-proxy.org 镜像', url: 'https://gh-proxy.org/https://github.com/{repo}/releases/download/v{version}/{file}' }
  ],
  checkOnStart: true
};
