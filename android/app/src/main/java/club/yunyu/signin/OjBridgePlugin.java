package club.yunyu.signin;

import android.content.Intent;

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
        OjWebViewActivity.start(getBridge().getActivity(), callId, url, mode, source, autoClose, prefillUser, silent);
    }
}
