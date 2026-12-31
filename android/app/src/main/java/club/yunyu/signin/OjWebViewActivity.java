package club.yunyu.signin;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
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
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

import com.getcapacitor.JSObject;

import org.json.JSONObject;

import java.lang.ref.WeakReference;

/**
 * OJ 页面抓取容器。
 * - 静默模式（silent）：供后台拉取名单/班级/作业/排行榜使用，透明无动画、WebView 全透明且不抢焦点，
 *   用户看不到页面跳转；遇到登录/验证页时立即返回结果并关闭，由前端弹出可见登录页。
 * - 可见模式（openLogin）：正常展示登录页与顶部返回栏。
 */
public class OjWebViewActivity extends AppCompatActivity {
    private static WeakReference<OjWebViewActivity> CURRENT = new WeakReference<>(null);

    private WebView web;
    private TextView urlLabel;
    private String callId = "";
    private String mode = "detect";
    private String source = "";
    private boolean autoClose = true;
    private boolean silent = false;
    private boolean waitLogin = false;
    private String baseUrl = "";
    private String prefillUser = "";
    private String prefillPass = "";
    private String argJson = "";

    static void start(Context ctx, String callId, String url, String mode, String source, boolean autoClose, String prefillUser, boolean silent, String argJson) {
        OjWebViewActivity cur = CURRENT.get();
        if (cur != null && !cur.isFinishing() && !cur.isDestroyed() && cur.silent == silent) {
            /* 复用同模式的 WebView 时同步预填账号，避免登录页拿不到默认账号 */
            cur.prefillUser = prefillUser == null ? "" : prefillUser;
            cur.argJson = argJson == null ? "" : argJson;
            cur.navigate(callId, url, mode, source, autoClose);
            return;
        }
        Intent i = new Intent(ctx, OjWebViewActivity.class);
        i.putExtra("callId", callId);
        i.putExtra("url", url);
        i.putExtra("mode", mode);
        i.putExtra("source", source);
        i.putExtra("autoClose", autoClose);
        i.putExtra("silent", silent);
        i.putExtra("prefillUser", prefillUser == null ? "" : prefillUser);
        i.putExtra("arg", argJson == null ? "" : argJson);
        ctx.startActivity(i);
        if (silent && ctx instanceof Activity) {
            try { ((Activity) ctx).overridePendingTransition(0, 0); } catch (Exception ignored) {}
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        CURRENT = new WeakReference<>(this);
        Intent i = getIntent();
        silent = i.getBooleanExtra("silent", false);
        waitLogin = i.getBooleanExtra("waitLogin", false);
        baseUrl = i.getStringExtra("baseUrl");
        if (baseUrl == null) baseUrl = "";
        prefillUser = i.getStringExtra("prefillUser");
        if (prefillUser == null) prefillUser = "";
        prefillPass = i.getStringExtra("prefillPass");
        if (prefillPass == null) prefillPass = "";
        argJson = i.getStringExtra("arg");
        if (argJson == null) argJson = "";

        if (silent) {
            /* 不加载可见布局：窗口透明 + 1 个透明 WebView，完成抓取后立即结束，无白屏、无转场 */
            applySilentWindow();
            web = new WebView(this);
            web.setAlpha(0f);
            web.setBackgroundColor(Color.TRANSPARENT);
            setContentView(web, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        } else {
            setContentView(R.layout.activity_oj_webview);
            web = findViewById(R.id.oj_web);
            urlLabel = findViewById(R.id.oj_url);
            Button back = findViewById(R.id.oj_back);
            back.setOnClickListener(v -> finish());
            /* Android 15+ 强制边到边：给页面容器补出状态栏/手势条安全区，避免顶部标题栏被状态栏压住 */
            if (Build.VERSION.SDK_INT >= 35) {
                ViewGroup content = findViewById(android.R.id.content);
                View root = content != null && content.getChildCount() > 0 ? content.getChildAt(0) : null;
                if (root != null) {
                    ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
                        Insets b = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
                        v.setPadding(b.left, b.top, b.right, b.bottom);
                        return WindowInsetsCompat.CONSUMED;
                    });
                }
            }
        }
        configureWeb();
        navigate(i.getStringExtra("callId"), i.getStringExtra("url"), i.getStringExtra("mode"),
                i.getStringExtra("source"), i.getBooleanExtra("autoClose", true));
    }

    private void applySilentWindow() {
        try {
            Window w = getWindow();
            w.addFlags(WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE);
            w.setDimAmount(0f);
            w.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
        } catch (Exception ignored) {}
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void configureWeb() {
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
        if (!silent) web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                return false;
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                if (!silent && urlLabel != null) urlLabel.setText(url);
                if (!silent && url != null && url.contains("/login")) prefillLogin(v);
                try { CookieManager.getInstance().flush(); } catch (Exception ignored) {}
                v.postDelayed(OjWebViewActivity.this::injectParser, 800);
            }
        });
    }

    /* 回填账号与已加密保存的密码（若存在）；不自动提交表单，密码确认与验证码仍由用户完成 */
    private void prefillLogin(WebView v) {
        String user = prefillUser == null ? "" : prefillUser;
        String pass = prefillPass == null ? "" : prefillPass;
        if (user.isEmpty() && pass.isEmpty()) return;
        String js = "(function(){var u=" + JSONObject.quote(user) + ",p=" + JSONObject.quote(pass) + ";try{"
                + "var el=document.getElementById('username');"
                + "if(el&&u&&!el.value){el.value=u;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));}"
                + "var pw=document.getElementById('password');"
                + "if(pw&&p&&!pw.value){pw.value=p;pw.dispatchEvent(new Event('input',{bubbles:true}));pw.dispatchEvent(new Event('change',{bubbles:true}));}"
                + "if(pw)setTimeout(function(){try{pw.focus();}catch(e){}},300);"
                + "}catch(e){}})();";
        v.evaluateJavascript(js, null);
    }

    private void navigate(String callId, String url, String mode, String source, boolean autoClose) {
        if (callId == null || callId.isEmpty() || url == null || url.isEmpty()) return;
        this.callId = callId;
        this.mode = mode == null ? "detect" : mode;
        this.source = source == null ? "" : source;
        this.autoClose = autoClose;
        if (urlLabel != null) urlLabel.setText(url);
        web.loadUrl(url);
    }

    private void injectParser() {
        if (callId == null || callId.isEmpty() || source == null || source.isEmpty()) return;
        /* 支持解析器返回 Promise（题目搜索/新建页预填等异步场景）与附加参数 arg（JSON 字面量） */
        String argLit = (argJson == null || argJson.isEmpty()) ? "null" : argJson;
        String js = "(function(){var SRC=" + JSONObject.quote(source) + ";var ARG=" + argLit +
                ";var post=function(r){try{window.YunyuBridge.postResult(JSON.stringify(r||{ok:false,reason:'empty'}));}catch(e){}};" +
                "try{(0,eval)(SRC);var r=window.YUNYU_OJ_PARSE(" + JSONObject.quote(mode) + ",ARG);" +
                "if(r&&typeof r.then==='function'){r.then(post,function(e){post({ok:false,reason:String(e&&e.message||e)});});}else{post(r);}" +
                "}catch(e){post({ok:false,reason:String(e)});}})();";
        web.evaluateJavascript(js, null);
    }

    private class Bridge {
        @JavascriptInterface
        public void postResult(String json) {
            runOnUiThread(() -> {
                if (callId == null || callId.isEmpty()) return;
                JSObject res = new JSObject();
                try {
                    JSONObject raw = new JSONObject(json);
                    java.util.Iterator<String> keys = raw.keys();
                    while (keys.hasNext()) { String k = keys.next(); res.put(k, raw.get(k)); }
                } catch (Exception e) { res.put("ok", false); res.put("reason", "解析结果格式错误"); }
                /* 添加账号模式：停留在登录/安全验证页时不返回；登录成功进入 OJ 页面后回传该账号 Cookie 并自动关闭 */
                if (waitLogin) {
                    String pageUrl = res.optString("url", "");
                    boolean onAuthPage = res.optBoolean("isLogin", false) || res.optBoolean("isVerify", false) || pageUrl.contains("/login");
                    if (!onAuthPage && res.optBoolean("ok", false)) {
                        String cookies = "";
                        try {
                            CookieManager cm = CookieManager.getInstance();
                            cookies = cm.getCookie(baseUrl);
                            cm.flush();
                        } catch (Exception ignored) {}
                        /* 登录成功后把本次密码加密落盘（兜底，避免仅经原生入口登录时漏存） */
                        if (!prefillUser.isEmpty() && !prefillPass.isEmpty()) {
                            OjPasswordStore.save(OjWebViewActivity.this, prefillUser, prefillPass);
                        }
                        JSObject out = new JSObject();
                        out.put("ok", true);
                        out.put("loggedIn", true);
                        out.put("cookies", cookies == null ? "" : cookies);
                        String doneId = callId;
                        callId = "";
                        OjBridgePlugin.resolve(doneId, out);
                        finish();
                    }
                    return;
                }
                boolean needLogin = !res.optBoolean("ok", false) &&
                        (res.optBoolean("isLogin", false) || res.optBoolean("isVerify", false));
                /* 静默抓取：无论成功还是遇到登录页，立即返回结果并关闭，不把透明页留在前台 */
                boolean stay = !autoClose || (needLogin && !silent);
                if (needLogin && !silent) Toast.makeText(OjWebViewActivity.this, "请在此页面完成 OJ 登录后再重试", Toast.LENGTH_LONG).show();
                String doneId = callId;
                callId = "";
                OjBridgePlugin.resolve(doneId, res);
                if (!stay) finish();
            });
        }
    }

    @Override
    public void onBackPressed() {
        if (!silent && !waitLogin && web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (!callId.isEmpty()) OjBridgePlugin.rejectPending(callId, "user_canceled");
        if (CURRENT.get() == this) CURRENT = new WeakReference<>(null);
        super.onDestroy();
    }
}
