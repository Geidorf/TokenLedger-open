package com.jeidorf.tokenledger.mobile

import android.util.Base64
import javax.crypto.Cipher
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * 加密偏好项的落盘信封：`Base64(iv) + "." + Base64(ciphertext)`，AAD 绑定 preference key。
 *
 * 这段此前在 `DashboardCache` 与 `QuotaCache` 里**各写一遍**，只有密钥别名与报错文案不同。
 * 信封是**落盘格式**：AAD 绑定、128 位标签、两段 Base64 任何一条在两个实现之间漂开，就会有一半
 * 缓存读不出来，而没有任何测试比对过两份实现是否一致。
 *
 * [envelopeLabel] 只用于解密失败时的报错文案，让日志能指出是哪一份缓存坏了。
 */
internal class AesGcmPreferenceCipher(
    private val keyAlias: String,
    private val envelopeLabel: String
) {
    fun encrypt(preferenceKey: String, plaintext: String): String {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateSecretKey())
        cipher.updateAAD(preferenceKey.toByteArray(Charsets.UTF_8))
        val payload = cipher.doFinal(plaintext.toByteArray(Charsets.UTF_8))
        return Base64.encodeToString(cipher.iv, Base64.NO_WRAP) + "." +
            Base64.encodeToString(payload, Base64.NO_WRAP)
    }

    fun decrypt(preferenceKey: String, encrypted: String): String {
        val parts = encrypted.split('.', limit = 2)
        require(parts.size == 2) { "Invalid $envelopeLabel envelope" }
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(
            Cipher.DECRYPT_MODE,
            getOrCreateSecretKey(),
            GCMParameterSpec(GCM_TAG_BITS, Base64.decode(parts[0], Base64.NO_WRAP))
        )
        cipher.updateAAD(preferenceKey.toByteArray(Charsets.UTF_8))
        return String(cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), Charsets.UTF_8)
    }

    private fun getOrCreateSecretKey(): SecretKey = KeystoreAesGcm.getOrCreate(keyAlias)

    private companion object {
        const val TRANSFORMATION = "AES/GCM/NoPadding"
        const val GCM_TAG_BITS = 128
    }
}
