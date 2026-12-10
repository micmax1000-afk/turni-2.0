package turniaccessorio.ps;

import android.app.Activity;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.Scope;

import java.util.Collections;

/**
 * Backup Drive silenzioso: chiede a Google un token di accesso nuovo senza mai
 * aprire schermate (niente selettore account, niente consenso).
 *
 * Usa AuthorizationClient.authorize() con lo scope drive.file, la stessa chiamata
 * che il plugin @capawesome/capacitor-google-sign-in fa internamente DOPO il
 * selettore account — qui invece si salta quel primo passaggio, perché per il
 * backup serve solo il token, non l'identità dell'utente.
 *
 * - Se l'account ha già concesso lo scope, Google restituisce il token in silenzio.
 * - Se serve un'interazione (consenso revocato, account cambiato...), Google
 *   restituisce una PendingIntent (hasResolution == true): NON la lanciamo mai.
 *   Si rifiuta con SERVE_ACCESSO e il backup automatico salta in silenzio;
 *   l'utente ricollega Google con un tocco dalla pagina Backup (signIn normale).
 * - Non salva nulla: il token torna solo al JavaScript, che lo tiene in memoria.
 */
@CapacitorPlugin(name = "DriveSilenzioso")
public class DriveSilenziosoPlugin extends Plugin {

    @PluginMethod
    public void ottieniToken(PluginCall call) {
        String clientId = call.getString("clientId");
        if (clientId == null || clientId.isEmpty() || clientId.startsWith("INSERISCI-QUI")) {
            call.reject("Client ID Google mancante", "CONFIGURAZIONE");
            return;
        }
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Attività non disponibile", "NESSUNA_ATTIVITA");
            return;
        }
        AuthorizationRequest richiesta = AuthorizationRequest.builder()
                .setRequestedScopes(Collections.singletonList(new Scope("https://www.googleapis.com/auth/drive.file")))
                .requestOfflineAccess(clientId)
                .build();
        Identity.getAuthorizationClient(activity)
                .authorize(richiesta)
                .addOnSuccessListener(risultato -> {
                    if (risultato.hasResolution()) {
                        call.reject("Serve l'accesso interattivo a Google Drive", "SERVE_ACCESSO");
                        return;
                    }
                    String token = risultato.getAccessToken();
                    if (token == null || token.isEmpty()) {
                        call.reject("Google non ha restituito un token di accesso", "NESSUN_TOKEN");
                        return;
                    }
                    JSObject risposta = new JSObject();
                    risposta.put("accessToken", token);
                    call.resolve(risposta);
                })
                .addOnFailureListener(errore -> call.reject(
                        errore != null && errore.getMessage() != null ? errore.getMessage() : "Autorizzazione Google non riuscita",
                        "AUTORIZZAZIONE_FALLITA"));
    }
}
