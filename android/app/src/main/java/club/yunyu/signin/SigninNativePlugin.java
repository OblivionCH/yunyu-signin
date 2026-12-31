package club.yunyu.signin;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageInfo;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import android.view.View;
import android.view.WindowInsets;
import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.ResponseBody;

/* 应用内升级：多镜像下载 → SHA-256 校验 → 调起系统安装。
 * 镜像仅换线路，APK 校验值与 GitHub Release version.json 一致。
 * 未授权「安装未知应用」时抛出 INSTALL_BLOCKED::，安装包留在缓存供授权后一键续装。 */
@CapacitorPlugin(name = "SigninNative")
public class SigninNativePlugin extends Plugin {
    private static final String APK_NAME = "yunyu-signin-update.apk";
    /* 单线程即可：下载是串行的，避免每次调用都新建线程池造成泄漏 */
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();
    /* 下载进度（0~99，未在下载为 -1）：供前端轮询兜底，事件回调不可靠时进度条也能照常走 */
    private static volatile int DL_PERCENT = -1;
    /* 共享盘 WebDAV 请求专用线程池与客户端：支持 PROPFIND / MKCOL 等系统 HttpURLConnection 不允许的方法 */
    private static final ExecutorService DAV_EXECUTOR = Executors.newSingleThreadExecutor();
    private static final OkHttpClient DAV_CLIENT = new OkHttpClient();

    /* 通用 WebDAV / HTTP 请求（由网页层组装地址与请求头，原生只负责发请求并回传状态码/响应头/响应体）：
     * 入参：method（GET/PUT/DELETE/PROPFIND/MKCOL）、url、headers（JSON 对象）、bodyB64（可选）、timeoutMs（默认 15000）
     * 返回：{ status, headers: { etag, lastModified, contentLength }, bodyB64 } */
    @PluginMethod
    public void davRequest(PluginCall call) {
        final String method = call.getString("method", "GET");
        final String url = call.getString("url", "");
        final String bodyB64 = call.getString("bodyB64", "");
        final int timeoutMs = call.getInt("timeoutMs", 15000);
        final JSObject headers = call.getObject("headers", new JSObject());
        if (url == null || url.isEmpty()) { call.reject("缺少请求地址"); return; }
        DAV_EXECUTOR.execute(() -> {
            Response resp = null;
            try {
                Request.Builder rb = new Request.Builder().url(url);
                if (headers != null) {
                    java.util.Iterator<String> it = headers.keys();
                    while (it.hasNext()) {
                        String k = it.next();
                        String v = headers.optString(k, null);
                        if (k != null && v != null) rb.header(k, v);
                    }
                }
                RequestBody body = null;
                if (bodyB64 != null && !bodyB64.isEmpty()) {
                    byte[] data = Base64.decode(bodyB64, Base64.DEFAULT);
                    body = RequestBody.create(MediaType.parse("application/octet-stream"), data);
                }
                rb.method(method, body);
                OkHttpClient cli = DAV_CLIENT.newBuilder()
                        .connectTimeout(timeoutMs, TimeUnit.MILLISECONDS)
                        .readTimeout(timeoutMs, TimeUnit.MILLISECONDS)
                        .writeTimeout(timeoutMs, TimeUnit.MILLISECONDS)
                        .callTimeout(timeoutMs, TimeUnit.MILLISECONDS)
                        .build();
                resp = cli.newCall(rb.build()).execute();
                ResponseBody rbody = resp.body();
                byte[] bytes = rbody != null ? rbody.bytes() : new byte[0];
                JSObject rh = new JSObject();
                rh.put("etag", resp.header("ETag") == null ? "" : resp.header("ETag"));
                rh.put("lastModified", resp.header("Last-Modified") == null ? "" : resp.header("Last-Modified"));
                rh.put("contentLength", resp.header("Content-Length") == null ? "" : resp.header("Content-Length"));
                JSObject ret = new JSObject();
                ret.put("status", resp.code());
                ret.put("headers", rh);
                ret.put("bodyB64", bytes.length == 0 ? "" : Base64.encodeToString(bytes, Base64.NO_WRAP));
                call.resolve(ret);
            } catch (Exception e) {
                String msg = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
                call.reject("网络异常：" + msg, e);
            } finally {
                if (resp != null) { try { resp.close(); } catch (Exception ignored) {} }
            }
        });
    }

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

    /* 系统栏安全区（单位 dp，等于网页 CSS px）：
     * Android 15+ 强制边到边时 WebView 会顶到状态栏下方，按 WebView 实际屏幕位置判断被系统栏盖住的部分；
     * 旧系统由系统自己把内容放在状态栏下方，这里返回 0，避免网页重复留白。 */
    @PluginMethod
    public void getSafeArea(PluginCall call) {
        JSObject ret = new JSObject();
        float top = 0f, bottom = 0f;
        try {
            Activity act = getActivity();
            View decor = act == null ? null : act.getWindow().getDecorView();
            View web = getBridge() == null ? null : getBridge().getWebView();
            WindowInsets wi = decor == null ? null : decor.getRootWindowInsets();
            if (wi != null && web != null) {
                Insets bars = WindowInsetsCompat.toWindowInsetsCompat(wi)
                        .getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
                int[] dl = new int[2];
                decor.getLocationOnScreen(dl);
                int[] wl = new int[2];
                web.getLocationOnScreen(wl);
                if (wl[1] <= dl[1] + 1) top = bars.top;                                        // 顶端贴屏幕顶：补状态栏/刘海
                if (wl[1] + web.getHeight() >= dl[1] + decor.getHeight() - 1) bottom = bars.bottom; // 底端贴屏幕底：补手势条
            }
            float d = getContext().getResources().getDisplayMetrics().density;
            ret.put("top", Math.round(top / d));
            ret.put("bottom", Math.round(bottom / d));
        } catch (Exception e) {
            ret.put("top", 0);
            ret.put("bottom", 0);
        }
        call.resolve(ret);
    }

    /* 做题详情横屏全屏：锁定 Activity 方向为横屏 / 还原竖屏，AndroidManifest 已声明 configChanges，
     * 旋转不会重建 WebView，网页层只需重算安全区并铺满横屏表格。 */
    @PluginMethod
    public void setOrientation(PluginCall call) {
        boolean landscape = call.getBoolean("landscape", false);
        try {
            Activity act = getActivity();
            if (act == null) { call.reject("Activity 未就绪"); return; }
            act.runOnUiThread(() -> act.setRequestedOrientation(
                landscape ? ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE : ActivityInfo.SCREEN_ORIENTATION_PORTRAIT));
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("landscape", landscape);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("切换屏幕方向失败", e);
        }
    }

    /* 签到情况截图：保存为 PNG（Android 10+ 写入相册 Pictures/云屿签到，旧系统写入应用图片目录并通知相册扫描） */
    @PluginMethod
    public void saveImage(PluginCall call) {
        String dataUrl = call.getString("dataUrl");
        String name = call.getString("name", "yunyu-signin.png");
        if (dataUrl == null || dataUrl.isEmpty()) { call.reject("缺少图片数据"); return; }
        try {
            byte[] bytes = decodePng(dataUrl);
            name = safeImageName(name);
            Context ctx = getContext();
            JSObject ret = new JSObject();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentResolver resolver = ctx.getContentResolver();
                ContentValues cv = new ContentValues();
                cv.put(MediaStore.Images.Media.DISPLAY_NAME, name);
                cv.put(MediaStore.Images.Media.MIME_TYPE, "image/png");
                cv.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/云屿签到");
                cv.put(MediaStore.Images.Media.IS_PENDING, 1);
                Uri uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, cv);
                if (uri == null) throw new Exception("无法在相册创建文件");
                try (OutputStream out = resolver.openOutputStream(uri)) {
                    if (out == null) throw new Exception("无法写入相册");
                    out.write(bytes);
                }
                cv.clear();
                cv.put(MediaStore.Images.Media.IS_PENDING, 0);
                resolver.update(uri, cv, null, null);
                ret.put("location", "相册 Pictures/云屿签到/" + name);
            } else {
                File dir = ctx.getExternalFilesDir(Environment.DIRECTORY_PICTURES);
                if (dir == null) dir = new File(ctx.getFilesDir(), "pictures");
                if (!dir.exists()) dir.mkdirs();
                File outFile = new File(dir, name);
                try (FileOutputStream out = new FileOutputStream(outFile)) { out.write(bytes); }
                MediaScannerConnection.scanFile(ctx, new String[]{outFile.getAbsolutePath()}, new String[]{"image/png"}, null);
                ret.put("location", outFile.getAbsolutePath());
            }
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("保存图片失败：" + e.getMessage(), e);
        }
    }

    /* 签到情况截图：写入缓存后调起分享；target=wechat 时优先直接唤起微信发送，未安装则回退系统分享面板 */
    @PluginMethod
    public void shareImage(PluginCall call) {
        String dataUrl = call.getString("dataUrl");
        String name = call.getString("name", "yunyu-signin.png");
        String target = call.getString("target", "");
        if (dataUrl == null || dataUrl.isEmpty()) { call.reject("缺少图片数据"); return; }
        try {
            byte[] bytes = decodePng(dataUrl);
            name = safeImageName(name);
            Context ctx = getContext();
            File dir = new File(ctx.getCacheDir(), "share");
            if (!dir.exists()) dir.mkdirs();
            File file = new File(dir, name);
            try (FileOutputStream out = new FileOutputStream(file)) { out.write(bytes); }
            Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", file);
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType("image/png");
            send.putExtra(Intent.EXTRA_STREAM, uri);
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            JSObject ret = new JSObject();
            boolean sent = false;
            if ("wechat".equalsIgnoreCase(target)) {
                try {
                    Intent wx = new Intent(send);
                    wx.setPackage("com.tencent.mm");
                    wx.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(wx);
                    sent = true;
                    ret.put("app", "wechat");
                } catch (Exception ignore) { sent = false; }
            }
            if (!sent) {
                Intent chooser = Intent.createChooser(send, "分享签到情况截图");
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(chooser);
                ret.put("app", "chooser");
            }
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("分享失败：" + e.getMessage(), e);
        }
    }

    /* 用系统其他应用打开课程资料（PDF / Office / 压缩包）：写入应用缓存后经 FileProvider 以 ACTION_VIEW 交给外部应用。
     * 入参：name（显示文件名，含扩展名）、mime（可空，按扩展名猜）、base64（解密后的原始字节） */
    @PluginMethod
    public void openSharedFile(PluginCall call) {
        String name = call.getString("name", "file");
        String mime = call.getString("mime", "");
        String b64 = call.getString("base64", "");
        try {
            if (b64 == null || b64.isEmpty()) { call.reject("文件内容为空"); return; }
            byte[] bytes = Base64.decode(b64, Base64.DEFAULT);
            if (bytes == null || bytes.length == 0) { call.reject("文件内容为空"); return; }
            String safe = safeFileName(name);
            Context ctx = getContext();
            File dir = new File(ctx.getCacheDir(), "open");
            if (!dir.exists()) dir.mkdirs();
            /* 清理旧文件，避免缓存目录越攒越大 */
            File[] olds = dir.listFiles();
            if (olds != null) { for (File f : olds) { try { f.delete(); } catch (Exception ignored) {} } }
            File file = new File(dir, safe);
            try (FileOutputStream out = new FileOutputStream(file)) { out.write(bytes); }
            Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", file);
            String m = (mime == null || mime.isEmpty()) ? guessMime(safe) : mime;
            Intent view = new Intent(Intent.ACTION_VIEW);
            view.setDataAndType(uri, m);
            view.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            JSObject ret = new JSObject();
            try {
                ctx.startActivity(view);
                ret.put("ok", true);
                ret.put("app", "view");
            } catch (Exception e1) {
                /* 没有直接打开的应用时退回系统「发送/打开方式」选择器 */
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType(m);
                send.putExtra(Intent.EXTRA_STREAM, uri);
                send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                try {
                    Intent chooser = Intent.createChooser(send, "用其他应用打开");
                    chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(chooser);
                    ret.put("ok", true);
                    ret.put("app", "chooser");
                } catch (Exception e2) {
                    ret.put("ok", false);
                    ret.put("reason", "未找到可打开该文件的应用，请先安装 WPS 或 PDF 阅读器");
                }
            }
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("打开文件失败：" + e.getMessage(), e);
        }
    }

    private static String safeFileName(String name) {
        if (name == null || name.trim().isEmpty()) name = "file.bin";
        name = name.replaceAll("[\\\\/:*?\"<>|\\r\\n]+", "_").trim();
        if (name.length() > 80) {
            int dot = name.lastIndexOf('.');
            String ext = (dot > 0 && name.length() - dot <= 10) ? name.substring(dot) : "";
            name = name.substring(0, 80 - ext.length()) + ext;
        }
        return name.isEmpty() ? "file.bin" : name;
    }

    private static String guessMime(String name) {
        String n = name == null ? "" : name.toLowerCase();
        if (n.endsWith(".pdf")) return "application/pdf";
        if (n.endsWith(".doc")) return "application/msword";
        if (n.endsWith(".docx")) return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
        if (n.endsWith(".ppt")) return "application/vnd.ms-powerpoint";
        if (n.endsWith(".pptx")) return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
        if (n.endsWith(".xls")) return "application/vnd.ms-excel";
        if (n.endsWith(".xlsx")) return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
        if (n.endsWith(".zip")) return "application/zip";
        if (n.endsWith(".png")) return "image/png";
        if (n.endsWith(".jpg") || n.endsWith(".jpeg")) return "image/jpeg";
        if (n.endsWith(".webp")) return "image/webp";
        if (n.endsWith(".gif")) return "image/gif";
        if (n.endsWith(".txt") || n.endsWith(".md") || n.endsWith(".log")) return "text/plain";
        return "application/octet-stream";
    }

    private static byte[] decodePng(String dataUrl) throws Exception {
        String payload = dataUrl;
        int comma = payload.indexOf(',');
        if (comma >= 0) payload = payload.substring(comma + 1);
        byte[] bytes = Base64.decode(payload, Base64.DEFAULT);
        if (bytes == null || bytes.length == 0) throw new Exception("图片数据为空");
        return bytes;
    }

    private static String safeImageName(String name) {
        if (name == null) name = "yunyu-signin.png";
        name = name.replaceAll("[\\\\/:*?\"<>|\\s]+", "_");
        if (name.length() > 80) name = name.substring(name.length() - 80);
        if (!name.toLowerCase().endsWith(".png")) name += ".png";
        return name;
    }

    /** 当前下载进度（前端定时轮询；percent=-1 表示尚未开始，100 表示校验通过待安装） */
    @PluginMethod
    public void getDownloadProgress(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("percent", DL_PERCENT);
        call.resolve(ret);
    }

    /* 注意：不能用 call.getLong("size") —— org.json 会把 4MB 这类小于 int 上限的数字解析成 Integer，
     * getLong 只认 Long，会直接返回默认值 0，导致原生按 expectedSize>0 判定后永远不更新进度。 */
    private static long optLong(JSObject data, String name) {
        if (data == null) return 0L;
        try {
            Object v = data.opt(name);
            if (v instanceof Number) return ((Number) v).longValue();
            if (v instanceof String) return Long.parseLong(((String) v).trim());
        } catch (Exception ignored) {}
        return 0L;
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        JSArray urls = call.getArray("urls");
        String sha256 = call.getString("sha256");
        long expectedSize = optLong(call.getData(), "size");
        if (urls == null || urls.length() == 0 || sha256 == null || sha256.isEmpty()) {
            call.reject("缺少镜像地址或 SHA-256 校验值");
            return;
        }
        DL_PERCENT = 0;
        EXECUTOR.execute(() -> {
            String lastError = "所有镜像均下载失败";
            StringBuilder errors = new StringBuilder();
            try {
                for (int i = 0; i < urls.length(); i++) {
                    String url = urls.getString(i);
                    try {
                        DL_PERCENT = 0;
                        File apk = download(url, sha256, expectedSize);
                        DL_PERCENT = 100;
                        install(apk);
                        runOnUi(() -> call.resolve());
                        return;
                    } catch (InstallBlockedException e) {
                        DL_PERCENT = 100;
                        runOnUi(() -> call.reject("INSTALL_BLOCKED::" + e.getMessage()));
                        return;
                    } catch (Exception e) {
                        String msg = e.getMessage() == null ? e.toString() : e.getMessage();
                        lastError = msg;
                        if (errors.length() > 0) errors.append("；");
                        errors.append(hostOf(url)).append("：").append(msg);
                    }
                }
                DL_PERCENT = -1;
                String err = errors.length() > 0 ? "所有镜像均下载失败（" + errors + "）" : lastError;
                runOnUi(() -> call.reject(err));
            } catch (Exception e) {
                DL_PERCENT = -1;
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
        conn.setRequestProperty("Accept-Encoding", "identity");   /* 不要 gzip，保证字节数与 content-length 一致 */
        int code = conn.getResponseCode();
        if (code != 200) throw new Exception("HTTP " + code);
        /* 清单里没带 size（或被写成字符串/为 0）时退回用响应的 Content-Length 估算进度 */
        long size = expectedSize > 0 ? expectedSize : conn.getContentLengthLong();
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
                if (size > 0 && now - lastNotify > 300) {
                    int pct = (int) Math.min(99, total * 100 / size);
                    DL_PERCENT = pct;
                    final int fp = pct;
                    /* 事件通知放到 UI 线程发，保证 WebView 回调可送达；轮询 getDownloadProgress 作为兜底 */
                    runOnUi(() -> {
                        JSObject d = new JSObject();
                        d.put("percent", fp);
                        notifyListeners("downloadProgress", d);
                    });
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
        if (size > 0 && total != size) {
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
        /* 必须从 Activity 上下文、UI 线程拉起系统安装器，且不加 FLAG_ACTIVITY_NEW_TASK：
         * MainActivity 是 singleTask，若用 Application 上下文 + NEW_TASK 启动，安装界面会与本机
         * 任务栈冲突，表现为一闪即切回本程序，导致无法进入系统安装确认页。 */
        final Activity act = getActivity();
        if (act == null) throw new Exception("Activity 未就绪，无法拉起安装界面");
        final Intent launch = intent;
        runOnUi(() -> act.startActivity(launch));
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
