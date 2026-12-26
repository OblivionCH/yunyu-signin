package club.yunyu.signin;

import android.os.Bundle;
import android.webkit.ValueCallback;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(OjBridgePlugin.class);
        registerPlugin(SigninNativePlugin.class);
        super.onCreate(savedInstanceState);
    }

    /* 系统返回键交给网页层逐级处理：先关弹窗，再回上一页，其它模块先回点名首页；
     * 只有首页连按两次（网页层返回 "exit"）才真正退出，避免在子页面误退出。 */
    @Override
    public void onBackPressed() {
        if (bridge == null || bridge.getWebView() == null) {
            super.onBackPressed();
            return;
        }
        bridge.getWebView().evaluateJavascript(
            "(function(){try{return window.__ysHandleBack ? window.__ysHandleBack() : 'exit';}catch(e){return 'exit';}})()",
            new ValueCallback<String>() {
                @Override
                public void onReceiveValue(String value) {
                    if (value == null || value.contains("exit")) {
                        MainActivity.super.onBackPressed();
                    }
                }
            }
        );
    }
}
