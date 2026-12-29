package club.yunyu.signin;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.SecureRandom;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * OJ 账号密码本机加密存储：Android Keystore AES-256-GCM 密钥 + SharedPreferences 密文。
 * 仅用于在 OJ 登录页回填密码，不写进 WebView localStorage、不参与任何导出或上传。
 * 若密钥不可用（如卸载重装），自动丢弃旧密文，下次登录重新保存。
 */
public final class OjPasswordStore {
    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String ALIAS = "yunyu_oj_pwd_key";
    private static final String PREFS = "yunyu_oj_passwords";
    private static final String FIELD = "enc_map";
    private static final int GCM_TAG_BITS = 128;
    private static final int IV_BYTES = 12;

    private OjPasswordStore() {}

    private static SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance(KEYSTORE);
        ks.load(null);
        if (ks.containsAlias(ALIAS)) {
            return (SecretKey) ks.getKey(ALIAS, null);
        }
        KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
        kg.init(new KeyGenParameterSpec.Builder(ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return kg.generateKey();
    }

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static JSONObject readMap(Context ctx) {
        String enc = prefs(ctx).getString(FIELD, "");
        if (enc == null || enc.isEmpty()) return new JSONObject();
        try {
            byte[] raw = Base64.decode(enc, Base64.DEFAULT);
            if (raw.length <= IV_BYTES) return new JSONObject();
            byte[] iv = new byte[IV_BYTES];
            System.arraycopy(raw, 0, iv, 0, IV_BYTES);
            byte[] cipherText = new byte[raw.length - IV_BYTES];
            System.arraycopy(raw, IV_BYTES, cipherText, 0, cipherText.length);
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(GCM_TAG_BITS, iv));
            return new JSONObject(new String(c.doFinal(cipherText), StandardCharsets.UTF_8));
        } catch (Exception e) {
            prefs(ctx).edit().remove(FIELD).apply();
            return new JSONObject();
        }
    }

    private static void writeMap(Context ctx, JSONObject map) throws Exception {
        byte[] iv = new byte[IV_BYTES];
        new SecureRandom().nextBytes(iv);
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, key(), new GCMParameterSpec(GCM_TAG_BITS, iv));
        byte[] cipherText = c.doFinal(map.toString().getBytes(StandardCharsets.UTF_8));
        byte[] out = new byte[iv.length + cipherText.length];
        System.arraycopy(iv, 0, out, 0, iv.length);
        System.arraycopy(cipherText, 0, out, iv.length, cipherText.length);
        prefs(ctx).edit().putString(FIELD, Base64.encodeToString(out, Base64.DEFAULT)).apply();
    }

    public static boolean save(Context ctx, String user, String password) {
        if (user == null || user.isEmpty() || password == null || password.isEmpty()) return false;
        try {
            JSONObject map = readMap(ctx);
            map.put(user, password);
            writeMap(ctx, map);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    public static String get(Context ctx, String user) {
        if (user == null || user.isEmpty()) return "";
        try {
            return readMap(ctx).optString(user, "");
        } catch (Exception e) {
            return "";
        }
    }

    public static boolean has(Context ctx, String user) {
        return !get(ctx, user).isEmpty();
    }

    public static void remove(Context ctx, String user) {
        if (user == null || user.isEmpty()) return;
        try {
            JSONObject map = readMap(ctx);
            if (map.has(user)) {
                map.remove(user);
                writeMap(ctx, map);
            }
        } catch (Exception ignored) {}
    }
}
