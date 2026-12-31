package club.yunyu.signin;

import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.webkit.CookieManager;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

@CapacitorPlugin(name = "OjBridge")
public class OjBridgePlugin extends Plugin {
    private static final Map<String, PluginCall> PENDING = new ConcurrentHashMap<>();
    private static final AtomicInteger SEQ = new AtomicInteger(1);

    static String register(PluginCall call) {
        String id = "oj_" + SEQ.getAndIncrement();
        PENDING.put(id, call);
        return id;
    }

    static void resolve(String callId, JSObject result) {
        PluginCall call = PENDING.remove(callId);
        if (call != null) call.resolve(result);
    }

    static void rejectPending(String callId, String reason) {
        PluginCall call = PENDING.remove(callId);
        if (call != null) {
            JSObject r = new JSObject();
            r.put("ok", false);
            r.put("reason", reason);
            call.resolve(r);
        }
    }

    @PluginMethod
    public void openLogin(PluginCall call) {
        String loginUrl = call.getString("loginUrl");
        String source = call.getString("source", "");
        String prefillUser = call.getString("prefillUser", "");
        if (loginUrl == null || loginUrl.isEmpty()) {
            call.reject("缺少 OJ 登录地址");
            return;
        }
        String callId = register(call);
        Intent i = new Intent(getBridge().getActivity(), OjWebViewActivity.class);
        i.putExtra("callId", callId);
        i.putExtra("url", loginUrl);
        i.putExtra("mode", "detect");
        i.putExtra("source", source);
        i.putExtra("autoClose", false);
        i.putExtra("silent", false);
        i.putExtra("prefillUser", prefillUser == null ? "" : prefillUser);
        getBridge().getActivity().startActivity(i);
    }

    /* 添加账号：清空旧登录态 → 打开可见登录页（预填账号）→ 用户完成验证与登录后自动回传该账号 Cookie 凭证并关闭 */
    @PluginMethod
    public void loginAccount(PluginCall call) {
        String baseUrl = call.getString("baseUrl", "");
        String loginUrl = call.getString("loginUrl");
        String source = call.getString("source", "");
        String prefillUser = call.getString("prefillUser", "");
        if (loginUrl == null || loginUrl.isEmpty()) { call.reject("缺少 OJ 登录地址"); return; }
        final String base = (baseUrl == null || baseUrl.isEmpty()) ? loginUrl : baseUrl;
        final String user = prefillUser == null ? "" : prefillUser;
        final String callId = register(call);
        /* 密码来自本次输入，或该账号此前加密保存的密码；仅回填到登录页，不自动提交 */
        String pass = call.getString("prefillPass", "");
        if (pass == null || pass.isEmpty()) pass = OjPasswordStore.get(getContext(), user);
        final String finalPass = pass == null ? "" : pass;
        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        /* 先清空旧登录态，保证打开的是新账号登录页；回调线程不固定，统一 post 到主线程再启动 */
        cm.removeAllCookies(cleared -> {
            try { cm.flush(); } catch (Exception ignored) {}
            new Handler(Looper.getMainLooper()).post(() -> {
                Intent i = new Intent(getBridge().getActivity(), OjWebViewActivity.class);
                i.putExtra("callId", callId);
                i.putExtra("url", loginUrl);
                i.putExtra("mode", "detect");
                i.putExtra("source", source);
                i.putExtra("autoClose", true);
                i.putExtra("silent", false);
                i.putExtra("prefillUser", user);
                i.putExtra("prefillPass", finalPass);
                i.putExtra("waitLogin", true);
                i.putExtra("baseUrl", base);
                getBridge().getActivity().startActivity(i);
            });
        });
    }

    /* 读取当前 WebView 中某站点的 Cookie（用于升级时迁移老登录态 / 调试） */
    @PluginMethod
    public void getCookies(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.isEmpty()) { call.reject("缺少地址"); return; }
        try {
            String c = CookieManager.getInstance().getCookie(url);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("cookies", c == null ? "" : c);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("读取登录凭证失败：" + e.getMessage(), e);
        }
    }

    /* 写入指定账号的 Cookie 凭证（切换账号时恢复登录态，无需重新登录） */
    @PluginMethod
    public void setCookies(PluginCall call) {
        String url = call.getString("url");
        String cookies = call.getString("cookies", "");
        if (url == null || url.isEmpty()) { call.reject("缺少地址"); return; }
        Handler h = new Handler(Looper.getMainLooper());
        h.post(() -> {
            try {
                CookieManager cm = CookieManager.getInstance();
                cm.setAcceptCookie(true);
                cm.removeAllCookies(cleared -> h.post(() -> {
                    try {
                        int n = 0;
                        if (cookies != null && !cookies.isEmpty()) {
                            for (String part : cookies.split(";")) {
                                String kv = part.trim();
                                if (kv.isEmpty() || kv.indexOf('=') <= 0) continue;
                                /* 持久化 30 天，避免 App 重启后会话 Cookie 丢失 */
                                cm.setCookie(url, kv + "; path=/; Max-Age=2592000");
                                n++;
                            }
                        }
                        cm.flush();
                        JSObject ret = new JSObject();
                        ret.put("ok", true);
                        ret.put("count", n);
                        call.resolve(ret);
                    } catch (Exception e) { call.reject("写入登录凭证失败：" + e.getMessage(), e); }
                }));
            } catch (Exception e) { call.reject("写入登录凭证失败：" + e.getMessage(), e); }
        });
    }

    /* OJ 账号密码：仅加密保存于本机，用于登录页回填 */
    @PluginMethod
    public void savePassword(PluginCall call) {
        String user = call.getString("user", "");
        String password = call.getString("password", "");
        JSObject ret = new JSObject();
        ret.put("ok", OjPasswordStore.save(getContext(), user, password));
        call.resolve(ret);
    }

    @PluginMethod
    public void getSavedPassword(PluginCall call) {
        String user = call.getString("user", "");
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("has", OjPasswordStore.has(getContext(), user));
        call.resolve(ret);
    }

    @PluginMethod
    public void clearSavedPassword(PluginCall call) {
        String user = call.getString("user", "");
        OjPasswordStore.remove(getContext(), user);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void fetch(PluginCall call) {
        String url = call.getString("url");
        String mode = call.getString("mode", "detect");
        String source = call.getString("source", "");
        boolean autoClose = call.getBoolean("autoClose", true);
        if (url == null || url.isEmpty()) {
            call.reject("缺少目标页面地址");
            return;
        }
        String callId = register(call);
        String prefillUser = call.getString("prefillUser", "");
        /* 抓取默认走静默透明模式（不跳页面）；传 silent=false 才展示可见页面 */
        boolean silent = call.getBoolean("silent", autoClose);
        String arg = call.getString("arg", "");
        OjWebViewActivity.start(getBridge().getActivity(), callId, url, mode, source, autoClose, prefillUser, silent, arg);
    }

    /* 在可见 OJ WebView 中打开原始页面（题面/提交详情解析兜底） */
    @PluginMethod
    public void openPage(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.isEmpty()) { call.reject("缺少页面地址"); return; }
        Intent i = new Intent(getBridge().getActivity(), OjWebViewActivity.class);
        i.putExtra("callId", "");
        i.putExtra("url", url);
        i.putExtra("mode", "detect");
        i.putExtra("source", "");
        i.putExtra("autoClose", false);
        i.putExtra("silent", false);
        getBridge().getActivity().startActivity(i);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }
}
