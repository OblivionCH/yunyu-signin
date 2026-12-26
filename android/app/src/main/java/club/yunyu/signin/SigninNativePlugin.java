package club.yunyu.signin;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/* 应用内升级：多镜像下载 → SHA-256 校验 → 调起系统安装。
 * 镜像仅换线路，APK 校验值与 GitHub Release version.json 一致。
 * 未授权「安装未知应用」时抛出 INSTALL_BLOCKED::，安装包留在缓存供授权后一键续装。 */
@CapacitorPlugin(name = "SigninNative")
public class SigninNativePlugin extends Plugin {
    private static final String APK_NAME = "yunyu-signin-update.apk";
    /* 单线程即可：下载是串行的，避免每次调用都新建线程池造成泄漏 */
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();

    private static class InstallBlockedException extends Exception {
        InstallBlockedException(String msg) { super(msg); }
    }

    @PluginMethod
    public void getVersion(PluginCall call) {
        try {
            PackageInfo info = getContext().getPackageManager()
                    .getPackageInfo(getContext().getPackageName(), 0);
            String v = info.versionName;
            long code = Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
            JSObject ret = new JSObject();
            ret.put("version", v == null ? "1.0.0" : v);
            ret.put("code", code);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("获取版本失败", e);
        }
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        JSArray urls = call.getArray("urls");
        String sha256 = call.getString("sha256");
        long expectedSize = call.getLong("size", 0L);
        if (urls == null || urls.length() == 0 || sha256 == null || sha256.isEmpty()) {
            call.reject("缺少镜像地址或 SHA-256 校验值");
            return;
        }
        EXECUTOR.execute(() -> {
            String lastError = "所有镜像均下载失败";
            StringBuilder errors = new StringBuilder();
            try {
                for (int i = 0; i < urls.length(); i++) {
                    String url = urls.getString(i);
                    try {
                        File apk = download(url, sha256, expectedSize);
                        install(apk);
                        runOnUi(() -> call.resolve());
                        return;
                    } catch (InstallBlockedException e) {
                        runOnUi(() -> call.reject("INSTALL_BLOCKED::" + e.getMessage()));
                        return;
                    } catch (Exception e) {
                        String msg = e.getMessage() == null ? e.toString() : e.getMessage();
                        lastError = msg;
                        if (errors.length() > 0) errors.append("；");
                        errors.append(hostOf(url)).append("：").append(msg);
                    }
                }
                String err = errors.length() > 0 ? "所有镜像均下载失败（" + errors + "）" : lastError;
                runOnUi(() -> call.reject(err));
            } catch (Exception e) {
                runOnUi(() -> call.reject(e.getMessage() == null ? e.toString() : e.getMessage()));
            }
        });
    }

    @PluginMethod
    public void installCached(PluginCall call) {
        File apk = new File(getContext().getCacheDir(), APK_NAME);
        if (!apk.exists() || apk.length() < 1024) {
            call.reject("缓存安装包不存在或已失效，请重新下载");
            return;
        }
        try {
            install(apk);
            call.resolve();
        } catch (InstallBlockedException e) {
            call.reject("INSTALL_BLOCKED::" + e.getMessage());
        } catch (Exception e) {
            call.reject(e.getMessage() == null ? e.toString() : e.getMessage());
        }
    }

    /** 查询是否已获得「安装未知应用」授权（前端回到前台时用它决定是否自动续装） */
    @PluginMethod
    public void canInstall(PluginCall call) {
        boolean allowed = Build.VERSION.SDK_INT < 26 || getContext().getPackageManager().canRequestPackageInstalls();
        JSObject ret = new JSObject();
        ret.put("allowed", allowed);
        call.resolve(ret);
    }

    @PluginMethod
    public void openUnknownSources(PluginCall call) {
        runOnUi(() -> {
            if (Build.VERSION.SDK_INT >= 26) {
                Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getContext().getPackageName()));
                getContext().startActivity(intent);
            }
            call.resolve();
        });
    }

    private File download(String url, String sha256, long expectedSize) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        /* 连接 12s、读 12s：镜像回 200 后正文卡住（不出数据）时不要死等，尽快换下一个镜像 */
        conn.setConnectTimeout(12000);
        conn.setReadTimeout(12000);
        conn.setInstanceFollowRedirects(true);
        conn.setRequestMethod("GET");
        conn.setRequestProperty("User-Agent", "YunyuSignin/Android");
        conn.setRequestProperty("Accept", "application/octet-stream");
        int code = conn.getResponseCode();
        if (code != 200) throw new Exception("HTTP " + code);
        File tmp = new File(getContext().getCacheDir(), APK_NAME);
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        long total = 0;
        long lastNotify = 0;
        try (InputStream in = conn.getInputStream(); FileOutputStream out = new FileOutputStream(tmp)) {
            byte[] buf = new byte[32768];
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
                md.update(buf, 0, n);
                total += n;
                long now = System.currentTimeMillis();
                if (expectedSize > 0 && now - lastNotify > 300) {
                    JSObject d = new JSObject();
                    d.put("percent", (int) Math.min(99, total * 100 / expectedSize));
                    notifyListeners("downloadProgress", d);
                    lastNotify = now;
                }
            }
        } catch (Exception e) {
            tmp.delete();   /* 中途断开/取消时删掉半截包，避免污染缓存 */
            throw e;
        } finally {
            conn.disconnect();
        }
        String hash = hex(md.digest());
        if (!hash.equalsIgnoreCase(sha256)) {
            tmp.delete();
            throw new Exception("SHA-256 校验失败");
        }
        if (expectedSize > 0 && total != expectedSize) {
            tmp.delete();
            throw new Exception("文件大小不符");
        }
        return tmp;
    }

    private static String hostOf(String url) {
        try {
            String h = new URL(url).getHost();
            return h == null ? url : h;
        } catch (Exception e) {
            return url;
        }
    }

    private void install(File apk) throws Exception {
        Context ctx = getContext();
        if (Build.VERSION.SDK_INT >= 26 && !ctx.getPackageManager().canRequestPackageInstalls()) {
            Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + ctx.getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
            throw new InstallBlockedException("系统未允许本应用安装应用：已打开授权设置页，请开启「允许安装未知应用」后返回，点击「继续安装」");
        }
        Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", apk);
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, "application/vnd.android.package-archive");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        ctx.startActivity(intent);
    }

    private void runOnUi(Runnable r) {
        getBridge().getActivity().runOnUiThread(r);
    }

    private static String hex(byte[] b) {
        StringBuilder sb = new StringBuilder(b.length * 2);
        for (byte x : b) sb.append(Character.forDigit((x >> 4) & 0xf, 16)).append(Character.forDigit(x & 0xf, 16));
        return sb.toString();
    }
}
