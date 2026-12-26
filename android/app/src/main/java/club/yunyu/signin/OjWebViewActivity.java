package club.yunyu.signin;

import android.annotation.SuppressLint;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.Nullable;
import androidx.appcompat.app.AppCompatActivity;

import com.getcapacitor.JSObject;

import org.json.JSONObject;

import java.lang.ref.WeakReference;

public class OjWebViewActivity extends AppCompatActivity {
    private static WeakReference<OjWebViewActivity> CURRENT = new WeakReference<>(null);

    private WebView web;
    private TextView urlLabel;
    private String callId = "";
    private String mode = "detect";
    private String source = "";
    private boolean autoClose = true;
    private String prefillUser = "";

    static void start(Context ctx, String callId, String url, String mode, String source, boolean autoClose, String prefillUser) {
        OjWebViewActivity cur = CURRENT.get();
        if (cur != null && !cur.isFinishing() && !cur.isDestroyed()) {
            /* 复用已打开的 WebView 时也要更新预填账号，否则登录页拿不到默认账号 */
            cur.prefillUser = prefillUser == null ? "" : prefillUser;
            cur.navigate(callId, url, mode, source, autoClose);
            return;
        }
        Intent i = new Intent(ctx, OjWebViewActivity.class);
        i.putExtra("callId", callId);
        i.putExtra("url", url);
        i.putExtra("mode", mode);
        i.putExtra("source", source);
        i.putExtra("autoClose", autoClose);
        i.putExtra("prefillUser", prefillUser == null ? "" : prefillUser);
        ctx.startActivity(i);
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_oj_webview);
        CURRENT = new WeakReference<>(this);
        web = findViewById(R.id.oj_web);
        urlLabel = findViewById(R.id.oj_url);
        Button back = findViewById(R.id.oj_back);
        back.setOnClickListener(v -> finish());

        WebSettings ws = web.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setDatabaseEnabled(true);
        ws.setAllowFileAccess(false);
        ws.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        ws.setCacheMode(WebSettings.LOAD_DEFAULT);
        ws.setUserAgentString(ws.getUserAgentString() + " YunyuSignin/1.0");
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);
        web.addJavascriptInterface(new Bridge(), "YunyuBridge");
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                return false;
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                urlLabel.setText(url);
                if (url != null && url.contains("/login")) prefillLogin(v);
                try { CookieManager.getInstance().flush(); } catch (Exception ignored) {}
                v.postDelayed(OjWebViewActivity.this::injectParser, 800);
            }
        });

        Intent i = getIntent();
        prefillUser = i.getStringExtra("prefillUser");
        if (prefillUser == null) prefillUser = "";
        navigate(i.getStringExtra("callId"), i.getStringExtra("url"), i.getStringExtra("mode"),
                i.getStringExtra("source"), i.getBooleanExtra("autoClose", true));
    }

    /* 默认账号（如 novice）预填用户名，仅省去手输账号；密码与验证码仍由用户人工完成 */
    private void prefillLogin(WebView v) {
        if (prefillUser == null || prefillUser.isEmpty()) return;
        String js = "(function(){var u=" + JSONObject.quote(prefillUser) + ";try{"
                + "var el=document.getElementById('username');"
                + "if(el&&!el.value){el.value=u;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));"
                + "var p=document.getElementById('password');if(p)setTimeout(function(){try{p.focus();}catch(e){}},300);}"
                + "}catch(e){}})();";
        v.evaluateJavascript(js, null);
    }

    private void navigate(String callId, String url, String mode, String source, boolean autoClose) {
        if (callId == null || callId.isEmpty() || url == null || url.isEmpty()) return;
        this.callId = callId;
        this.mode = mode == null ? "detect" : mode;
        this.source = source == null ? "" : source;
        this.autoClose = autoClose;
        urlLabel.setText(url);
        web.loadUrl(url);
    }

    private void injectParser() {
        if (callId == null || callId.isEmpty() || source == null || source.isEmpty()) return;
        String js = "(function(){var SRC=" + JSONObject.quote(source) +
                ";try{(0,eval)(SRC);var r=window.YUNYU_OJ_PARSE(" + JSONObject.quote(mode) +
                ");window.YunyuBridge.postResult(JSON.stringify(r||{ok:false,reason:'empty'}));}" +
                "catch(e){window.YunyuBridge.postResult(JSON.stringify({ok:false,reason:String(e)}));}})();";
        web.evaluateJavascript(js, null);
    }

    private class Bridge {
        @JavascriptInterface
        public void postResult(String json) {
            runOnUiThread(() -> {
                JSObject res = new JSObject();
                try {
                    JSONObject raw = new JSONObject(json);
                    java.util.Iterator<String> keys = raw.keys();
                    while (keys.hasNext()) { String k = keys.next(); res.put(k, raw.get(k)); }
                } catch (Exception e) { res.put("ok", false); res.put("reason", "解析结果格式错误"); }
                boolean needLogin = !res.optBoolean("ok", false) &&
                        (res.optBoolean("isLogin", false) || res.optBoolean("isVerify", false));
                boolean stay = !autoClose || needLogin;
                if (needLogin) Toast.makeText(OjWebViewActivity.this, "请在此页面完成 OJ 登录后再重试", Toast.LENGTH_LONG).show();
                if (!stay && !callId.isEmpty()) {
                    String doneId = callId;
                    callId = "";
                    OjBridgePlugin.resolve(doneId, res);
                    finish();
                } else {
                    OjBridgePlugin.resolve(callId, res);
                    callId = "";
                }
            });
        }
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (!callId.isEmpty()) OjBridgePlugin.rejectPending(callId, "user_canceled");
        if (CURRENT.get() == this) CURRENT = new WeakReference<>(null);
        super.onDestroy();
    }
}
