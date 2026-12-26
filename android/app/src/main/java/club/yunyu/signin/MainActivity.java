package club.yunyu.signin;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        registerPlugin(OjBridgePlugin.class);
        registerPlugin(SigninNativePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
