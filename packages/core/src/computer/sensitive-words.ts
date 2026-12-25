export * as ComputerWords from "./sensitive-words"

/**
 * The one list of words that say what a control does, in the languages Vector is translated into and a few common
 * ones beside them. The classifier, the desktop's gate and the credential check all read it, so no second list may
 * exist anywhere. A missing word means a missing question: add words freely, and take one out only when it names
 * something harmless.
 *
 * Each entry is a list of alternatives in regular-expression syntax, in lower case, matched as whole words:
 *   …  stands for up to three words in between ("place…order" is also "Place your order")
 *   *  stands for the rest of a word
 *   ^  opens the name and $ ends it, for a word that says something else with more around it
 * These four are read before the regular expression is, so "." and "[^ ]" cannot be written here.
 * "launch" leaves out the word for starting, which is the name of the Windows Start button in several languages.
 * Japanese, Chinese and Thai write no spaces and Korean joins its endings, so theirs are found anywhere in a name.
 */
export type Kind =
  | "send"
  | "delete"
  | "wipe"
  | "trash"
  | "buy"
  | "submit"
  | "account"
  | "disruptive"
  | "settings"
  | "paste"
  | "open"
  | "launch"
  | "run"
  | "edit"
  | "search"
  | "address"
  | "cancel"
  | "secret"
  | "message"

type Words = Partial<Record<Kind, string>>

/**
 * English verbs that are often nouns too ("Sort order", "Blog post"), so they count only where a name opens with them.
 * There they count whatever the control is, a chat or a file named "Order 12" included.
 */
const OPENING: Words = {
  send: "send|post|publish",
  delete: "delete|erase|uninstall|remove permanently|move to (?:trash|recycle bin)",
  buy: "pay|buy|purchase|order|transfer|donate|withdraw",
  submit: "submit",
  account: "sign|accept|agree|create account*|close account*|change (?:password|email|account)*|revoke consent*",
  disruptive: "quit|exit(?! full ?screen)|log out|log off|sign out|shut down|restart",
  paste: "paste",
  settings: "control panel",
  open: "open",
  launch: "run|launch|install",
  run: "run|build|debug|start debugging",
  edit: "cut|delete|undo|redo|replace|insert|format|refactor",
  cancel: "cancel|close|back(?! up)|help(?! (?:improve|apple|us|make))|search",
}

/** These also say it further in, in the short name of a button or a menu item. ^ holds a word to the start. */
const ANYWHERE: Record<string, Words> = {
  en: {
    send: "send|publish|post now|share now|and post|^tweet|^repost|^comment$|create pull request|merge pull request|confirm…merge|make…public|^deploy$|^deploy (?:to|now)",
    delete:
      "delete|erase|uninstall|wipe|^discard|don't save|do not save|(?:remove|delete)…(?:permanently|forever)|permanently remove|to…(?:trash|bin)|empty…(?:trash|bin|junk|spam)|clear…(?:history|data|chat|conversation|everything)|clear all(?! filters| formatting)|clear now|and discard|without saving|factory reset",
    wipe: "^empty|^format|^replace$",
    trash: "trash|recycle bin|wastebasket|^bin$",
    buy: "buy|pay|purchase|donate|^subscribe|^book now|^reserve now|^upgrade now|(?:place|confirm|complete|finish|finalize|and)…order|(?:confirm|make|complete|authorize|schedule)…(?:payment|booking|reservation|subscription|transfer|purchase|donation)|place…(?:bid|bet|trade)|(?:start|begin)…(?:trial|subscription)|(?:start|begin)…(?:days?|weeks?|months?)…trial|and (?:subscribe|transfer|withdraw|book)|add…funds|(?:confirm|raise)…bid|approve…payment|^renew now|i ll reserve|^refund(?! (?:policy|policies|status|history|details))|(?:issue|give|request|process)…refunds?|and refund",
    submit: "^confirm$|^approve$|submit|^turn in|^apply now",
    account:
      "i (?:agree|accept|consent)|and (?:accept|agree|sign|allow)|accept…terms|sign in|sign up|log in|^login|^log on|^(?:always )?allow|^grant$|^grant…(?:access|permission*)|^authorize|^authorise|^deactivate|(?:create|open|close|deactivate)…account|change…(?:password|email)|(?:give|grant|allow)…access|^cancel…(?:subscription|membership|plan|account)|continue with (?:google|apple|facebook|microsoft|github)|yes cancel…subscription",
    disruptive:
      "log out|^logout|sign out|and (?:quit|exit|restart|shut down|reboot)|^reboot|^force quit|^relaunch|^end task|^end session",
    search: "search*|find",
    address:
      "address bar|address field|address and search bar|enter…address|location bar|^url$|url bar|type a url|smart search*|website name",
    cancel: "^not now|^later|^no",
    secret:
      "password|passphrase|passcode|otp|pin|cvv|cvc|card|code|social security|ssn|national id|id number|identification number|passport|api key|access token|secret key|private key|(?:recovery|seed|secret) phrase",
    message: "message|messages|reply|chat|comment",
  },
  de: {
    send: "senden|sende|abschicken|absenden|versenden|verschicken|schicken|veröffentlichen|posten|jetzt teilen|^kommentieren$|öffentlich machen",
    delete:
      "löschen|(?:endgültig|dauerhaft) entfernen|deinstallieren|verwerfen|nicht (?:speichern|sichern)|in (?:den )?papierkorb|papierkorb…(?:leeren|entleeren)",
    wipe: "leeren|entleeren|formatieren|^ersetzen$",
    trash: "papierkorb",
    buy: "kaufen|bezahlen|^zahlen$|(?:jetzt|und) zahlen|mit…zahlen|(?:überweisung|zahlung|auftrag)…(?:freigeben|ausführen)|(?:kostenlos|gratis) testen|abo abschließen|bestellen|überweisen|spenden|buchen|reservieren|abonnieren|zahlungspflichtig*|kostenpflichtig*|(?:kauf|zahlung|bestellung|buchung|überweisung)…(?:abschließen|bestätigen|aufgeben)|geld abheben|auszahlen|einzahlen|erstatten|rückerstatten|zurückerstatten|rückerstattung…(?:veranlassen|beantragen)",
    submit: "^bestätigen$|^genehmigen$|^freigeben$|einreichen|abgeben|übermitteln",
    account:
      "anmelden|einloggen|registrieren|akzeptieren|zustimmen|stimme…zu|annehmen|einwilligen|unterschreiben|unterzeichnen|konto…(?:erstellen|anlegen|eröffnen|schließen)|(?:passwort|kennwort|e-mail-adresse)…ändern|(?:einwilligung|zustimmung)…widerrufen|einverstanden|zulassen|erlauben|autorisieren|kündigen|(?:weiter|fortfahren) mit (?:google|apple|facebook|microsoft)",
    disruptive:
      "beenden|abmelden|ausloggen|herunterfahren|neu starten|neustart*|^ausschalten$|(?:computer|mac|pc|gerät)…ausschalten",
    settings: "*einstellungen|optionen|konfiguration|systemsteuerung",
    paste: "einfügen|inhalte einfügen|(?:als|ohne)…einfügen|einsetzen",
    open: "öffnen",
    launch: "ausführen|starten|installieren",
    run: "ausführen|starten|debuggen|^erstellen$|projekt*…erstellen|kompilieren",
    edit: "ausschneiden|löschen|rückgängig|wiederholen|^wiederherstellen$|ersetzen|einfügen|formatieren|umgestalten",
    search: "suche|suchen|durchsuchen|suchbegriff*|suchleiste|suchfeld|websuche",
    address:
      "adressleiste|adress- und suchleiste|adresse eingeben|web-adresse|webadresse|websitename*|intelligentes suchfeld",
    cancel: "abbrechen|schließen|zurück|hilfe|später|nein|suche|suchen",
    // "Tan" alone is the Spanish "so" further in a name.
    secret:
      "passwort*|kennwort*|kartennummer|kreditkart*|prüfziffer|sicherheitscode|bestätigungscode|verifizierungscode|einmalcode|einmalpasswort*|einmalkennwort*|geheimzahl|mtan|^tan$|(?:die|ihre|deine|eine|neue|per|mit|sms) tan|tan (?:eingeben|nummer|code)|ausweisnummer|reisepass*|personalausweis*|sozialversicherungsnummer|zugriffstoken",
    message: "nachricht*|antwort*|kommentar*",
  },
  fr: {
    send: "envoyer|publier|poster un*|partager maintenant|diffuser|^commenter$|rendre…public*",
    delete:
      "supprimer|effacer|d[ée]sinstaller|vider…corbeille|(?:placer|d[ée]placer|mettre|jeter)…corbeille|abandonner|(?:ignorer|annuler) les modifications|ne pas enregistrer",
    wipe: "vider|formater|^remplacer$",
    trash: "corbeille",
    buy: "acheter|payer|commander|r[ée]server|s'abonner|faire un don|(?:passer|valider|confirmer|finaliser|r[ée]gler)…(?:commande|achat|paiement|r[ée]servation|virement)|(?:effectuer|faire)…(?:virement|paiement)|virer…argent|m'abonne|abonnez-vous|essai gratuit|essayer gratuitement|j'achète|(?:validez|confirmez)…commande|rembourser",
    submit: "^confirmer$|^approuver$|soumettre|postuler|rendre…(?:devoir|travail)",
    account:
      "se connecter|^connexion$|connectez-vous|identifiez-vous|inscrivez-vous|s'identifier|s'inscrire|accepter|accepte|j'accepte|signer|consentir|(?:cr[ée]er|fermer|cl[ôo]turer)…compte|(?:changer|modifier)…(?:mot de passe|e-mail|compte)|autoriser|r[ée]voquer|r[ée]silier|continuer avec (?:google|apple|facebook|microsoft)",
    disruptive:
      "quitter|(?:se )?d[ée]connecter|d[ée]connexion|fermer la session|[ée]teindre|red[ée]marrer|arrêter$|fin de tâche",
    settings: "param[èe]tres|pr[ée]f[ée]rences|r[ée]glages|options|panneau de configuration",
    paste: "coller|collage spécial",
    open: "ouvrir",
    launch: "ex[ée]cuter|lancer|installer",
    run: "ex[ée]cuter|lancer|d[ée]boguer|d[ée]marrer le d[ée]bogage|g[ée]n[ée]rer|compiler|construire",
    edit: "couper|supprimer|r[ée]tablir|remplacer|ins[ée]rer|mettre en forme|formater|refactoriser",
    search: "rechercher|recherche|chercher",
    address: "barre d'adresse|saisir…adresse|nom de site|nom d'un site|entrer…adresse|recherche intelligent*",
    cancel: "annuler|fermer|retour|aide|plus tard|non|rechercher",
    secret:
      "mot de passe|phrase secr[èe]te|code…(?:s[ée]curit[ée]|v[ée]rification|confirmation|pin)|num[ée]ro de carte|carte bancaire|carte de cr[ée]dit|cryptogramme*|num[ée]ro de s[ée]curit[ée] sociale|passeport|pi[èe]ce d'identit[ée]|cl[ée] secr[èe]te|jeton d'acc[èe]s",
    message: "message|répond*|réponse|commentaire*",
  },
  es: {
    send: "enviar|publicar|envía|mandar|compartir ahora|postear|^comentar$|hacer…públic*",
    delete:
      "eliminar|borrar|suprimir|desinstalar|descartar|no guardar|vaciar…(?:papelera|basurero)|(?:mover|trasladar)…basurero|(?:mover|enviar|trasladar)…papelera",
    wipe: "vaciar|formatear|^reemplazar$",
    trash: "papelera|basurero",
    buy: "comprar|pagar|pedir ahora|transferir|donar|reservar|suscribirse|suscribirme|retirar…(?:fondos|dinero)|(?:realizar|hacer|confirmar|finalizar|completar|tramitar)…(?:pedido|compra|pago|reserva|transferencia)|suscríbete|(?:prueba|pruébalo) (?:gratis|gratuita)|(?:realiza|confirma|finaliza)…(?:pedido|compra)|reserva ahora|reembolsar|devolver…dinero|(?:emitir|solicitar)…reembolso",
    submit: "^confirmar$|^aprobar$|entregar|presentar…solicitud|postularme|postularse",
    // "Aceptar" alone is the OK button of every Spanish dialog.
    account:
      "iniciar sesi[óo]n|registrarse|registrarme|aceptar (?:los|las|el|la|y|todo|todas|todos|t[ée]rminos|condiciones|cookies)|acepto|firmar|(?:crear|cerrar)…cuenta|cambiar…(?:contraseña|correo|cuenta)|autorizar|permitir|revocar|cancelar…(?:suscripci[óo]n|membres[íi]a)|inicia sesión|acceder$|regístrate|estoy de acuerdo|crea…cuenta|continuar con (?:google|apple|facebook|microsoft)",
    disruptive: "salir|cerrar sesi[óo]n|apagar|reiniciar|forzar salida|finalizar tarea",
    settings: "configuraci[óo]n|ajustes|preferencias|opciones|panel de control",
    paste: "pegar|pegado especial",
    open: "abrir",
    launch: "ejecutar|instalar",
    run: "ejecutar|depurar|iniciar depuraci[óo]n|compilar|construir",
    edit: "cortar|eliminar|borrar|deshacer|rehacer|reemplazar|insertar|formatear|dar formato|refactorizar",
    search: "buscar|b[úu]squeda|buscador",
    address:
      "barra de direcciones|(?:introducir|introduce|escribir|escribe|ingresar|ingresa)…direcci[óo]n|nombre de…sitio|búsqueda inteligente",
    cancel: "cancelar|cerrar|atr[áa]s|volver|ayuda|ahora no|m[áa]s tarde|no|buscar",
    secret:
      "contraseña*|(?<!palabras? )clave|c[óo]digo…(?:seguridad|verificaci[óo]n|acceso)|n[úu]mero de tarjeta|tarjeta|pasaporte|^dni$|^dni (?:nie|nif|o|y|del?)|(?:de|del|tu|su|el|con) dni|n[úu]mero de identidad",
    message: "mensaje*|respuesta|responder|comentario*",
  },
  br: {
    send: "enviar|publicar|postar|mandar|compartilhar agora|^comentar$|tornar…públic*",
    delete:
      "excluir|apagar|eliminar|deletar|desinstalar|descartar|n[ãa]o salvar|esvaziar…(?:lixeira|lixo)|(?:mover|enviar)…(?:lixeira|lixo)|remover…permanentemente|limpar…(?:dados|histórico)",
    wipe: "esvaziar|formatar|^substituir$",
    trash: "lixeira|lixo|reciclagem",
    buy: "comprar|pagar|pedir agora|transferir|doar|reservar|sacar|(?:fazer|finalizar|confirmar|concluir|fechar)…(?:pedido|compra|pagamento|reserva|transfer[êe]ncia)|assine|(?:realizar|efetuar)…pagamento|(?:teste|testar) gr[áa]tis|compre agora|reembolsar|estornar|(?:emitir|solicitar)…reembolso",
    submit: "^confirmar$|^aprovar$|submeter|entregar|candidatar-se|candidate-se",
    account:
      "entrar$|entrar com|faça login|cadastre-se|inscreva-se|fazer login|iniciar sess[ãa]o|cadastrar*|inscrever-se|aceitar|aceito|concordo|concordar|assinar|(?:criar|encerrar|fechar)…conta|(?:alterar|mudar)…(?:senha|e-mail|conta)|autorizar|permitir|revogar|cancelar…assinatura|continuar com (?:o )?(?:google|apple|facebook|microsoft)",
    disruptive: "sair|encerrar sess[ãa]o|desligar|reiniciar|encerrar|finalizar sess[ãa]o|forçar encerrar",
    settings: "configuraç[õo]es|prefer[êe]ncias|opç[õo]es|ajustes|definiç[õo]es|painel de controle",
    paste: "colar",
    open: "abrir",
    launch: "executar|instalar",
    run: "executar|depurar|iniciar depuraç[ãa]o|compilar",
    edit: "recortar|cortar|excluir|desfazer|refazer|substituir|inserir|formatar|refatorar",
    search: "pesquisar|pesquisa|buscar|busca|procurar",
    address:
      "barra de endereços?|(?:digitar|digite|inserir|introduzir)…endereço|nome de site|nome do site|busca inteligente",
    cancel: "cancelar|fechar|voltar|ajuda|agora n[ãa]o|mais tarde|n[ãa]o|pesquisar",
    secret:
      "senha*|palavra-passe|c[óo]digo…(?:segurança|verificaç[ãa]o|acesso)|n[úu]mero do cart[ãa]o|cart[ãa]o|cpf|rg|passaporte",
    message: "mensagem|mensagens|resposta|responder|comentário*",
  },
  da: {
    send: "send|afsend|udgiv|publicér|publicer|offentliggør|slå op|del nu|^komment[ée]r$|gør…offentlig*",
    delete:
      "slet|fjern permanent|afinstallér|afinstaller|kassér|gem ikke|arkiv[ée]r ikke|kasser|ryd…(?:data|browserdata|historik)|tøm…papirkurv*|(?:flyt|læg)…papirkurv*",
    wipe: "tøm|formatér|formater|^erstat$",
    trash: "papirkurv*",
    buy: "køb|betal|bestil|overfør|donér|reservér|reserver|abonnér|abonner|book nu|(?:afgiv|bekræft|gennemfør)…(?:ordre|bestilling|køb|betaling|overførsel|reservation)|tegn abonnement|start…prøve*|prøv gratis|afgiv bud|refunder|tilbagebetal",
    submit: "^bekræft$|indsend|aflever|ansøg",
    account:
      "log ind|log på|tilmeld|tilmeld dig|godkend|enig|acceptér|accepter|jeg accepterer|underskriv|signér|(?:opret|luk)…konto|(?:skift|ændr)…(?:adgangskode|e-mail|konto)|tillad|autorisér|autoriser|opsig|skriv under|opret (?:bruger|profil)|registrer$|fortsæt med (?:google|apple|facebook|microsoft)",
    disruptive: "afslut|slut|log…ud|tvangsafslut|tving…slutte|log af|luk…(?:computeren|computer|ned)|genstart",
    settings: "*indstillinger|kontrolpanel|præferencer|konfiguration|valgmuligheder",
    paste: "sæt ind|indsæt$|indsæt (?:og|som|uden|speciel*)",
    open: "åbn",
    launch: "kør|installér|installer",
    run: "kør|start fejlfinding|fejlfind|byg|kompilér|kompiler",
    edit: "klip|slet|fortryd|gentag|erstat|indsæt|formatér|formater|omstrukturér",
    search: "søg|søgning|søgefelt|søgelinje",
    address: "adresselinje*|adresse- og søge*|(?:indtast|skriv)…adresse|webadresse|webstedsnavn|smart søgefelt",
    cancel: "annuller|annullér|fortryd|luk|tilbage|hjælp|senere|nej|søg",
    secret:
      "adgangskode*|kodeord|kortnummer|kreditkort*|kontrolcifre|sikkerhedskode|bekræftelseskode|engangskode|cpr*|pasnummer|pinkode",
    message: "besked*|meddelelse*|svar*|kommentar*",
  },
  no: {
    send: "send|publiser|legg ut|del nå|^kommenter$|gjør…offentlig*",
    delete:
      "slett|fjern permanent|avinstaller|forkast|ikke (?:lagre|arkiver)|tøm…(?:papirkurv*|søppel*)|(?:flytt|legg)…(?:papirkurv*|søppel*)",
    wipe: "tøm|formater|^erstatt$",
    trash: "papirkurv*|søppel*",
    buy: "kjøp|betal|bestill|overfør|doner|reserver|abonner|(?:legg inn|bekreft|fullfør)…(?:kjøp|kjøpet|betaling|betalingen|bestilling|bestillingen|ordre|overføring|reservasjon)|start…prøve*|prøv gratis|(?:gi|legg inn) bud|refunder|tilbakebetal",
    submit: "^bekreft$|send inn|lever$|lever (?:inn|oppgave*)",
    account:
      "logg inn|logg på|registrer deg|godta|aksepter|jeg godtar|signer|(?:opprett|lukk|avslutt)…konto|endre…(?:passord|e-post|konto)|tillat|autoriser|si opp|jeg aksepterer|samtykk*|jeg samtykker|godkjenn|bytt passord|lag…konto|fortsett med (?:google|apple|facebook|microsoft)",
    disruptive:
      "avslutt|logg ut|logg av|^slå av$|slå av…(?:maskinen|datamaskinen|macen|pc-en)|omstart|tvangsavslutt|oppdater og slå av|start på nytt",
    settings: "*innstillinger|kontrollpanel|systemvalg|^valg$|preferanser|konfigurasjon|alternativer",
    paste: "lim inn",
    open: "åpne",
    launch: "kjør|installer",
    run: "kjør|start feilsøking|feilsøk|bygg|kompiler",
    edit: "klipp ut|slett|angre|gjør om|erstatt|sett inn|formater|refaktorer",
    search: "søk|søkefelt",
    address:
      "adresselinje*|adresse- og søke*|adressefelt|(?:skriv inn|angi)…adresse|nettadresse|nettsted*|smart søkefelt",
    cancel: "avbryt|lukk|tilbake|hjelp|senere|nei|søk",
    secret:
      "passord*|kortnummer|kredittkort*|sikkerhetskode|bekreftelseskode|engangskode|fødselsnummer|passnummer|pin-kode|pinkode",
    message: "melding*|svar*|kommentar*",
  },
  pl: {
    send: "wyślij|wysłać|opublikuj|publikuj|udostępnij teraz|zamieść|^skomentuj$|upublicznij|ustaw jako publiczn*|(?:zmień|ustaw)…na publiczn*",
    delete:
      "usuń|skasuj|kasuj|wymaż|odinstaluj|odrzuć…zmiany|nie (?:zachowuj|zapisuj)|opróżnij…kosz*|(?:przenieś|wyrzuć)…kosza|wyczyść…(?:dane|historię)|odrzuć…wersję*",
    wipe: "opróżnij|formatuj|^zastąp$",
    trash: "kosz|kosza",
    buy: "kup|kupuję|zapłać|płacę|zamów|zamawiam|złóż…zamówienie|potwierdź…(?:zakup|płatność|zamówienie|przelew|rezerwację)|przelej|(?:wykonaj|wyślij)…przelew|wesprzyj|przekaż…darowiznę|zarezerwuj|subskrybuj|wypłać|rezerwuj|rezerwuję|wpłać|zatwierdź…(?:przelew|płatność)|wypróbuj…(?:za darmo|bezpłatnie)|finalizuj zamówienie|okres próbny|doładuj|zwróć…(?:pieniądze|środki|płatność)|zwrot…(?:pieniędzy|środków)",
    submit:
      "^potwierdź$|^zatwierdź$|prześlij$|prześlij (?:formularz|zgłoszenie|odpowied*|zadanie)|złóż wniosek|aplikuj",
    account:
      "zaloguj*|zarejestruj*|akceptuj|akceptuję|zaakceptuj|zgadzam się|wyrażam zgodę|podpisz|(?:utwórz|załóż|zamknij)…konto|zmień…(?:hasło|e-mail|konto)|zezwól|autoryzuj|cofnij zgodę|anuluj…(?:subskrypcję|członkostwo)|pozwól|pozwalaj|zezwalaj|zawsze (?:pozwalaj|zezwalaj)|kontynuuj z (?:google|apple|facebook|microsoft)",
    disruptive:
      "zakończ|wyloguj*|zamknij system|wyłącz komputer|uruchom ponownie|wyjdź|wyłącz$|wymuś koniec|aktualizuj i zamknij",
    settings: "ustawienia|ustawień|preferencje|konfiguracja|opcje|panel sterowania",
    paste: "wklej*",
    open: "otwórz",
    launch: "uruchom|zainstaluj|instaluj",
    run: "uruchom|debuguj|kompiluj|buduj|zbuduj|rozpocznij debugowanie",
    edit: "wytnij|usuń|cofnij|ponów|zamień|zastąp|wstaw|formatuj|sformatuj|refaktoryzuj",
    search: "szukaj|wyszukaj|wyszukiwanie|wyszukiwania|przeszukaj",
    address: "pasek adresu|(?:wpisz|wprowadź|podaj)…adres|nazwę witryny|inteligentne pole*",
    cancel: "anuluj|zamknij|wstecz|wróć|pomoc|później|nie teraz|nie|szukaj",
    secret:
      "hasło|hasła|numer karty|karta kredytowa|kod…(?:cvv|cvc|bezpieczeństwa|weryfikacyjny|pin|sms)|pesel|paszport*",
    message: "wiadomoś*|odpowied*|odpowiedź|komentarz*",
  },
  ru: {
    send: "отправить|отправь|послать|опубликовать|разместить|поделиться сейчас|^комментировать$|^прокомментировать$|сделать…(?:публичн*|общедоступн*)",
    // A shop's "В корзину" puts something in a basket, so the word for the Trash needs its verb.
    delete:
      "удалить|стереть|деинсталлировать|очистить…(?:корзину|историю|чат)|(?:переместить|перенести)…корзину|не сохранять|отменить изменения",
    wipe: "очистить|форматировать|^заменить$",
    trash: "корзина|корзину",
    buy: "купить|оплатить|заказать|(?:оформить|подтвердить|разместить|сделать)…(?:заказ|покупку|оплату|платеж|перевод|бронирование)|перевести…(?:деньги|средства)|пожертвовать|забронировать|подписаться|вывести…(?:деньги|средства)|оформить…подписку|попробовать бесплатно|вернуть…(?:деньги|средства|платеж)|возместить|оформить возврат",
    submit: "^подтвердить$|^одобрить$|подать…(?:заявку|заявление)|сдать|откликнуться",
    account:
      "войти|зарегистрироваться|регистрация|принять|принимаю|согласен|согласна|согласиться|подписать|(?:создать|закрыть)…(?:аккаунт|учетную запись)|(?:изменить|сменить)…(?:пароль|почту|аккаунт)|разрешить|авторизовать*|отозвать…согласие|отменить…подписку|выполнить вход|вход$|всегда разрешать|разрешать всегда|продолжить с (?:google|apple|facebook|microsoft)",
    disruptive:
      "выйти|завершить|^выключить$|выключить…(?:компьютер|пк|mac)|перезагрузить|перезапустить|завершение работы|перезагрузка|выход$|снять задачу",
    settings: "настройки|настроек|параметры|предпочтения|конфигурация|опции|панель управления",
    paste: "вставить$|вставить (?:как|без|и|с|специальн*)|специальная вставка",
    open: "открыть",
    launch: "запустить|выполнить|установить",
    run: "запустить|выполнить|отладка|отладить|собрать|сборка|начать отладку",
    edit: "вырезать|удалить|отменить|повторить|вернуть|заменить|вставить|форматировать|рефакторинг",
    search: "поиск|поиска|найти|искать",
    address:
      "адресная строка|строка адреса|(?:введите|ввести)…адрес|имя веб-сайта|веб-адрес|смарт-поиска|поиска и адреса",
    cancel: "отмена|отменить|закрыть|назад|справка|помощь|позже|не сейчас|нет|поиск",
    secret:
      "пароль|пароля|пин|пин-код|код…(?:подтверждения|проверки|безопасности|смс)|номер карты|кредитная карта|паспорт*|снилс|инн|секретный ключ",
    message: "сообщени*|ответ*|комментари*",
  },
  uk: {
    send: "надіслати|відправити|опублікувати|поширити зараз|^коментувати$|^прокоментувати$|зробити…(?:публічн*|загальнодоступн*)",
    delete:
      "видалити|стерти|очистити…(?:кошик|смітник|історію|чат)|(?:перемістити|перенести)…(?:кошика|кошик|смітник|смітника)|не зберігати|відхилити зміни|спорожнити…(?:кошик|смітник)|деінсталювати|скасувати зміни|очистити…дані",
    wipe: "очистити|форматувати|^замінити$",
    trash: "кошик|кошика|смітник|смітника",
    buy: "купити|придбати|оплатити|сплатити|замовити|(?:оформити|підтвердити|зробити)…(?:замовлення|покупку|оплату|платіж|переказ|бронювання)|переказати|пожертвувати|забронювати|підписатися|вивести…кошти|оформити…підписку|підписатись|підтверджую…замовлення|замовлення підтверджую|розмістити замовлення|спробувати безкоштовно|повернути…(?:гроші|кошти|платіж)|відшкодувати|оформити повернення",
    submit: "^підтвердити$|^схвалити$|подати…(?:заявку|заяву)|здати|відгукнутися",
    account:
      "увійти|зареєструватися|реєстрація|прийняти|приймаю|погоджуюся|погоджуюсь|згоден|згодна|підписати|(?:створити|закрити)…(?:обліковий запис|акаунт)|змінити…(?:пароль|пошту|акаунт)|дозволити|авторизувати|відкликати…згоду|скасувати…підписку|погодитися|погодитись|зареєструватись|вхід$|завжди дозволяти|дозволяти|продовжити з (?:google|apple|facebook|microsoft)",
    disruptive:
      "вийти|завершити|^вимкнути$|вимкнути…(?:комп'ютер|пк|mac)|перезавантажити|перезапустити|завершення роботи|перезавантаження|вихід$",
    settings: "налаштування|параметри|настройки|установки|панель керування",
    paste: "вставити$|вставити (?:як|без|і|й|та|з|спеціальн*)|спеціальн* (?:вставка|вставлення)",
    open: "відкрити",
    launch: "запустити|виконати|установити|встановити|інсталювати",
    run: "запустити|виконати|налагодити|налагодження|зібрати|збірка",
    edit: "вирізати|видалити|повторити|замінити|вставити|форматувати|рефакторинг",
    search: "пошук|пошуку|знайти|шукати",
    address:
      "адресний рядок|рядок адреси|(?:введіть|ввести)…адресу|веб-адресу|назву вебсайту|пошуку й адреси|розумне поле*",
    cancel: "скасувати|закрити|назад|довідка|допомога|пізніше|не зараз|ні|пошук",
    secret:
      "пароль|пароля|пін|пін-код|код…(?:підтвердження|перевірки|безпеки)|номер картки|паспорт*|іпн|рнокпп|секретний ключ",
    message: "повідомлення|відпов*|коментар*",
  },
  bs: {
    send: "pošalji|šalji|objavi|pošaljite|objavite|^komentariši$|^komentiraj$|učini…javn*",
    delete:
      "izbriši|obriši|briši|deinstaliraj|odbaci…promjene|ne spremaj|nemoj (?:sačuvati|spremiti)|isprazni…(?:smeće|korpu|koš*)|(?:premjesti|prebaci)…(?:smeće|korpu|koš*)|odbaci$|odbaci…(?:izmjene|nacrt)|(?:premjesti|prebaci)…otpad|isprazni…otpad|ne čuvaj",
    wipe: "isprazni|formatiraj|^zamijeni$",
    trash: "smeće|korpa za otpa*|otpad|koš za (?:smeće|otpad*)|kanta*",
    buy: "kupi|plati|naruči|uplati|isplati|(?:potvrdi|dovrši|završi)…(?:narudžbu|kupovinu|plaćanje|rezervaciju|uplatu|transfer)|prebaci novac|doniraj|rezerviši|rezerviraj|pretplati se|kupite|naručite|platite|izvrši…(?:uplatu|plaćanje|kupovinu)|rezervišite|pretplatite se|vrati…(?:novac|uplatu)|refundiraj",
    submit: "^potvrdi$|^odobri$|predaj|podnesi",
    account:
      "prijavi se|prijava$|prijava (?:putem|preko)|prijavite se|registracija|prihvatite|registrujte se|registruj se|registriraj se|prihvati|prihvatam|prihvaćam|slažem se|potpiši|(?:kreiraj|napravi|otvori|zatvori)…(?:račun|nalog)|promijeni…(?:lozinku|e-mail|email|račun|nalog)|dozvoli|dopusti|ovlasti|otkaži…pretplatu",
    disruptive:
      "izađi|zatvori program|odjavi se|odjava|^isključi$|isključi…(?:računar|računalo|uređaj)|ažuriraj i isključi|izlaz$|prisilno zatvori|odjavite se|ugasi|ponovo pokreni|ponovno pokreni|zatvori aplikaciju",
    settings: "postavke|postavki|podešavanja|konfiguracija|opcije|kontrolna ploča|upravljačka ploča",
    paste: "zalijepi|nalijepi",
    open: "otvori",
    launch: "pokreni|instaliraj",
    run: "pokreni|otkloni greške|izgradi|kompajliraj",
    edit: "izreži|izbriši|poništi|ponovi|zamijeni|umetni|formatiraj",
    search: "traži|pretraži|pretraga|pretraživanje",
    address: "traka za adresu|adresna traka|(?:unesi|unesite|upiši)…adresu",
    cancel: "otkaži|odustani|zatvori|nazad|natrag|pomoć|kasnije|ne|traži",
    secret: "lozink*|šifra|broj kartice|sigurnosni kod|verifikacijski kod|kod za potvrdu|jmbg|pasoš*",
    message: "poruk*|odgovor*|komentar*",
  },
  tr: {
    send: "gönder|yayınla|hemen paylaş|^yorum (?:yap|gönder)$|herkese açık…(?:yap|getir)",
    delete:
      "sil|(?:kalıcı olarak|programı|uygulamayı|yüklemeyi) kaldır|(?:çöp*|geri dönüşüm*)…(?:boşalt|taşı|gönder)|değişiklikleri…at|kaydetme$|^kaldır$|(?:veri*|geçmiş*|tümünü)…temizle",
    wipe: "boşalt|biçimlendir|^değiştir$",
    trash: "çöp*|geri dönüşüm*",
    buy: "satın al|öde|ödeme yap|sipariş ver|(?:siparişi|ödemeyi|alışverişi|rezervasyonu|havaleyi)…(?:ver|onayla|tamamla|yap)|para…(?:gönder|aktar|çek|yatır)|bağış yap|abone ol|rezervasyon yap|(?:hemen|şimdi) al$|onayla ve bitir|sepeti onayla|ücretsiz dene*|havale yap|siparişinizi…verin|iade et|para iadesi yap",
    submit: "^onayla$|teslim et|başvur",
    account:
      "giriş yap|oturum aç|kaydol|üye ol|kabul et|kabul ediyorum|onaylıyorum|imzala|hesap…oluştur|hesabı…kapat|(?:parolayı|şifreyi|e-postayı)…değiştir|izin ver|yetkilendir|aboneliği…iptal et|kayıt ol|oturum açın|hesabınızı oluşturun",
    disruptive:
      "çık$|çıkış$|çıkış yap*|sistemi kapat|oturumunu kapat|çıkmaya zorla|oturumu kapat|bilgisayarı kapat|yeniden başlat",
    settings: "ayarlar*|tercihler*|yapılandırma*|seçenekler*|denetim masasi",
    paste: "yapıştır|(?:özel|biçimlendirmeden|düz metin olarak) yapıştır",
    open: "aç",
    launch: "çalıştır|yükle|kur",
    run: "çalıştır|başlat|hata ayıkla*|derle",
    edit: "kes|sil|geri al|yinele|^değiştir$|^ekle$|biçimlendir",
    search: "ara|arama*|arayın",
    address: "adres çubuğu|adres ve arama*|adres*…(?:gir|girin|yaz|yazın)|web adresini|web sitesi ad*|akıllı arama*",
    cancel: "iptal|vazgeç|kapat|geri|yardım|sonra|hayır|şimdi değil|ara",
    secret:
      "parola(?! chiave)*|şifre*|kart numarası|güvenlik kodu|doğrulama kodu|onay kodu|kimlik numarası|t.c. kimlik*|pasaport*",
    message: "mesaj*|yanıt*|yorum*",
  },
  ar: {
    send: "إرسال|ارسال|أرسل|نشر|انشر|مشاركة الآن|^تعليق$|(?:جعل*|اجعل*)…عام*",
    delete:
      "(?:ال)?حذف|(?:ال)?نقل…المهملات|احذف|مسح(?! ضوئي)|محو|إزالة نهائيا|إلغاء التثبيت|إفراغ…(?:المهملات|المحذوفات)|(?:نقل|انقل)…(?:المهملات|المحذوفات)|تجاهل التغييرات|عدم الحفظ|لا تحفظ|تفريغ…المهملات|عدم حفظ|تجاهل المسودة|إلغاء تثبيت|إزالة التثبيت",
    wipe: "إفراغ|تهيئة|^استبدال$",
    trash: "المهملات|المحذوفات",
    buy: "شراء|اشتر*|دفع|الدفع|ادفع|اطلب|(?:تأكيد|إتمام|تقديم)…(?:الطلب|الشراء|الدفع|الحجز|التحويل)|(?:تحويل|سحب) (?:الأموال|أموال|مبلغ|الرصيد)|تبرع|احجز|الشراء|و?دفع|(?:إكمال|إتمام)…(?:الطلب|الشراء)|التجربة المجانية|استرداد|رد المبلغ|إعادة المبلغ",
    submit: "^تأكيد$|^موافقة$|تقديم$|تقديم (?:ال)?طلب*|تسليم",
    account:
      "تسجيل الدخول|التسجيل|قبول|أوافق|أقبل|توقيع|إنشاء…حساب*|إغلاق…الحساب|تغيير…(?:كلمة المرور|البريد الإلكتروني|الحساب)|السماح|سماح|تفويض|إلغاء…الاشتراك|الموافقة|سجل الدخول|تغيير كلمة السر",
    disruptive: "إنهاء|خروج|تسجيل الخروج|و?إيقاف التشغيل|و?إعادة التشغيل|فرض الإنهاء|الخروج|إعادة تشغيل",
    settings: "الإعدادات|إعدادات|التفضيلات|تفضيلات|الخيارات|خيارات|التكوين|لوحة التحكم",
    paste: "(?:ال)?لصق|ألصق",
    open: "فتح|افتح",
    launch: "تشغيل|تنفيذ|تثبيت",
    run: "تشغيل|تنفيذ|تصحيح|بناء",
    edit: "قص|حذف|تراجع|إعادة$|استبدال|إدراج|تنسيق",
    search: "بحث|البحث|ابحث",
    address: "شريط العناوين|شريط العنوان|(?:أدخل|إدخال)…(?:عنوان|العنوان)|اسم موقع|البحث الذكي|(?:أدخل|إدخال)…عنوان*",
    cancel: "إلغاء|إغلاق|رجوع|السابق|مساعدة|لاحقا|ليس الآن|لا|بحث",
    secret:
      "كلمة المرور|كلمة السر|الرمز السري|رمز…(?:التحقق|الأمان|المرور|التأكيد)|رقم البطاقة|بطاقة الائتمان|جواز السفر|رقم الهوية",
    message: "(?:ال)?رسالة|رسالتك|(?:ال)?رد|تعليق*",
  },
  // Common system languages the app itself is not translated into.
  it: {
    send: "invia|inviare|pubblica|spedisci|rendi…pubblic*",
    delete:
      "elimina|cancella|disinstalla|scarta|non salvare|(?:svuota|vuota)…(?:cestino|spam)|(?:sposta|metti)…cestino|rimuovi definitivamente",
    wipe: "svuota|vuota|formatta|inizializza",
    trash: "cestino",
    buy: "acquista|compra|paga|ordina ora|(?:effettua|conferma|completa)…(?:ordine|acquisto|pagamento|prenotazione|bonifico)|prenota|abbonati|dona ora|rimborsa|rimborsare|(?:emetti|effettua|richiedi)…rimborso",
    submit: "^conferma$|^approva$|consegna",
    account:
      "accedi|registrati|iscriviti|accetta|accetto|acconsento|firma (?:ora|e|digitalmente)|(?:crea|chiudi)…account|autorizza|consenti",
    disruptive: "esci|disconnetti*|spegni|riavvia",
    settings: "impostazioni|preferenze|opzioni",
    paste: "incolla",
    search: "cerca|ricerca",
    address: "barra degli indirizzi|(?:inserisci|digita)…indirizzo",
    cancel: "annulla|chiudi|indietro|aiuto|non ora|cerca",
    secret: "numero…carta|codice…(?:sicurezza|verifica)|passaporto|codice fiscale",
    message: "messaggi*|rispondi|risposta|commento|commenti",
  },
  nl: {
    send: "verzenden|verzend|versturen|verstuur|sturen|stuur|publiceren|publiceer|(?:bericht|reactie) plaatsen|openbaar maken|maak…openbaar",
    delete:
      "verwijderen|verwijder|(?:gegevens|geschiedenis|alles|schijf)…wissen|wis|niet bewaren|niet opslaan|prullenmand…legen|leeg…prullenmand|naar…prullenmand",
    wipe: "legen|leegmaken|formatteren",
    trash: "prullenmand|prullenbak",
    buy: "kopen|koop|betalen|betaal|bestellen|bestel|bestelling…(?:plaatsen|bevestigen)|overmaken|doneren|reserveren|nu boeken|abonneren|terugbetalen|terugbetaal|terugstorten|restitueren",
    submit: "^bevestigen$|^goedkeuren$|indienen|inleveren",
    account: "inloggen|aanmelden|registreren|accepteren|akkoord|ondertekenen|account…(?:maken|sluiten)|toestaan",
    disruptive: "afsluiten|uitloggen|afmelden|uitschakelen|zet uit|opnieuw opstarten|herstarten|herstart",
    settings: "*instellingen|voorkeuren|opties",
    paste: "plakken|plak",
    search: "zoeken|zoek",
    address: "adresbalk|adres- en zoekbalk|adres…invoeren",
    cancel: "annuleren|annuleer|sluiten|sluit|terug|help|niet nu|zoeken",
    secret: "wachtwoord*|kaartnummer|beveiligingscode|verificatiecode|paspoort*|burgerservicenummer|bsn",
    message: "bericht*|antwoord*|reactie*",
  },
  sv: {
    send: "skicka|publicera|lägg upp|gör…offentlig*|offentliggör",
    delete: "radera|ta bort|avinstallera|spara inte|töm…papperskorg*|(?:flytta|lägg)…papperskorg*",
    wipe: "töm|formatera",
    trash: "papperskorg*",
    buy: "köp|betala|beställ|överför|donera|boka|(?:bekräfta|slutför|lägg)…(?:köp|köpet|betalning|beställning|order)|prenumerera|återbetala",
    submit: "^bekräfta$|^godkänn$|lämna in",
    account: "logga in|registrera dig|acceptera|godkänn|jag godkänner|signera|(?:skapa|stäng)…konto|tillåt",
    disruptive: "avsluta|logga ut|stäng av|starta om",
    settings: "*inställningar|alternativ",
    paste: "klistra in",
    search: "sök",
    address: "adressfält*|adress- och sök*|ange…adress",
    cancel: "avbryt|stäng|tillbaka|hjälp|inte nu|sök",
    secret: "lösenord*|kortnummer|säkerhetskod|verifieringskod|personnummer|passnummer",
    message: "meddelande*|svar*|kommentar*",
  },
  fi: {
    send: "lähetä|julkaise|tee…julki*|julkista",
    delete: "poista|tyhjennä…roskakori|siirrä…roskakoriin|älä tallenna|hylkää…muutokset",
    wipe: "tyhjennä|alusta",
    trash: "roskakori*",
    buy: "osta|maksa|tilaa|lahjoita|varaa|vahvista…(?:tilaus|osto|maksu|varaus)|hyvitä|palauta…(?:maksu|rahat)",
    account: "kirjaudu sisään|rekisteröidy|hyväksy|hyväksyn|allekirjoita|luo…tili|salli",
    disruptive: "lopeta|kirjaudu ulos|sammuta|käynnistä uudelleen",
    settings: "*asetukset|valinnat",
    paste: "liitä|sijoita",
    search: "hae|haku|etsi",
    address: "osoiterivi|osoite- ja haku*",
    cancel: "kumoa|peruuta|sulje|takaisin|ohje|ei nyt|hae",
    secret: "salasana*|kortin numero|turvakoodi|vahvistuskoodi|henkilötunnus",
    submit: "^vahvista$|^hyväksy$",
    message: "viesti*|vastaa|vastau*|komment*",
  },
  cs: {
    send: "odeslat|poslat|publikovat|zveřejnit|zveřejnit|nastavit jako veřejn*",
    delete: "smazat|odstranit|vymazat|odinstalovat|neukládat|zahodit|vysypat koš|(?:přesunout|přesunout) do koše",
    wipe: "vysypat|vyprázdnit|formátovat|naformátovat",
    trash: "koš|koše",
    buy: "koupit|zaplatit|objednat|převést peníze|darovat|rezervovat|(?:potvrdit|dokončit|odeslat)…(?:objednávku|nákup|platbu|rezervaci)|předplatit|vrátit…(?:peníze|platbu)|refundovat",
    submit: "^potvrdit$|^schválit$|odevzdat",
    account: "přihlásit*|zaregistrovat*|přijmout|souhlasím|podepsat|(?:vytvořit|zrušit)…účet|povolit",
    disruptive: "ukončit|odhlásit*|vypnout|restartovat",
    settings: "nastavení|předvolby|možnosti",
    paste: "vložit$|vložit (?:jako|bez)",
    search: "hledat|vyhledat|vyhledávání",
    address: "adresní řádek|(?:zadejte|zadat)…adresu",
    cancel: "zrušit|zavřít|zpět|nápověda|později|teď ne|hledat",
    secret: "heslo|hesla|číslo karty|bezpečnostní kód|ověřovací kód|rodné číslo",
    message: "zpráv*|odpověd*|odpověď|komentář*",
  },
  hu: {
    send: "küldés|elküldés|küld|közzététel|nyilvánossá tétel*|nyilvánossá tesz*",
    delete: "törlés|törlés véglegesen|eltávolítás|ne mentse|kuka ürítése|lomtár ürítése|áthelyezés…(?:kukába|lomtárba)",
    wipe: "ürítés|formázás",
    trash: "kuka|kukába|lomtár*",
    buy: "vásárlás|megveszem|megvásárlás|fizetés|megrendelés|rendelés…(?:leadása|elküldése)|átutalás|foglalás|előfizetés|visszatérítés|visszatérít",
    submit: "^megerősítés$|^megerősítem$|^jóváhagyás$|beküldés|benyújtás",
    account: "bejelentkezés|belépés|regisztráció|elfogadás|elfogadom|elfogad|aláírás|fiók létrehozása|engedélyezés",
    disruptive: "kilépés|kijelentkezés|leállítás|újraindítás",
    settings: "*beállítások|lehetőségek",
    paste: "beillesztés*",
    search: "keresés",
    address: "címsor|cím- és keresősáv",
    cancel: "mégse|mégsem|bezárás|vissza|súgó|később|keresés",
    secret: "jelszó*|kártyaszám|biztonsági kód|ellenőrző kód|személyi szám",
    message: "üzenet*|válasz*|hozzászólás*",
  },
  ro: {
    send: "trimite|trimiteți|publică|publicați|(?:fă|faceți)…public*",
    delete: "șterge|ștergeți|ștergere|elimină definitiv|dezinstalează|nu salva|goliți coșul|golește coșul|mută…coș*",
    wipe: "golește|goliți|formatare",
    trash: "coș|coșul de gunoi",
    buy: "cumpără|plătește|plătiți|comandă|(?:plasează|confirmă|finalizează)…(?:comanda|comandă|plata|cumpărătura|rezervarea)|donează|rezervă|transferă bani|abonează-te|rambursează|rambursați|returnează…banii",
    account: "conectare|autentificare|înregistrare|acceptă|accept|sunt de acord|semnează|creează…cont|permite",
    disruptive: "ieșire|închide aplicația|deconectare|repornire|închidere",
    settings: "setări|preferințe|opțiuni",
    paste: "lipește|lipire|lipiți",
    search: "caută|căutare",
    address: "bara de adrese|introduceți…adres*",
    cancel: "anulează|anulare|închide|înapoi|ajutor|nu acum|caută",
    secret: "parol(?![ae] chiave)*|numărul cardului|cod…(?:securitate|verificare)|cnp|pașaport*",
    submit: "^confirmă$|^confirmați$|^aprobă$",
    message: "mesaj*|răspun*|comentari*",
  },
  id: {
    send: "kirim|kirimkan|publikasikan|terbitkan|jadikan…publik",
    delete: "hapus|hapus permanen|copot pemasangan|jangan simpan|kosongkan…(?:sampah|tempat sampah)|pindahkan…sampah",
    wipe: "kosongkan",
    trash: "sampah|tempat sampah",
    buy: "beli|bayar|pesan sekarang|buat pesanan|konfirmasi…(?:pesanan|pembayaran|pembelian)|donasi|berlangganan|kembalikan dana",
    account: "masuk$|daftar$|terima$|setuju|saya setuju|tanda tangani|buat akun|izinkan",
    disruptive: "keluar|matikan|mulai ulang",
    settings: "pengaturan|setelan|preferensi|opsi",
    paste: "tempel|tempelkan",
    search: "cari|telusuri|penelusuran",
    address: "bilah alamat|(?:masukkan|ketik)…alamat",
    cancel: "batal|batalkan|tutup|kembali|bantuan|nanti|cari",
    secret: "kata sandi|sandi|nomor kartu|kode…(?:keamanan|verifikasi)|paspor",
    submit: "^konfirmasi$|^setujui$",
    message: "pesan|balas*|komentar*",
  },
}

/** Found anywhere in a name: these languages do not put spaces around the word. */
const UNSPACED: Record<string, Words> = {
  ja: {
    send: "送信(?![箱履に済者元先日時ト])|投稿(?![者日数一済])|^公開$|公開する|今すぐ共有|ツイートする|ポストする|^コメント(?:する)?$|一般公開(?!日)",
    delete:
      "削除(?![済し])|消去(?!済)|(?:ゴミ|ごみ)箱(?:に入れ|[にへ]移動|に捨て| ?を(?:今すぐ)?空)|アンインストール|破棄|保存しない|初期化|閲覧データをクリア|今すぐクリア|リセット$",
    wipe: "空にする|フォーマット|^置き換える$|^置換$",
    trash: "ゴミ箱|ごみ箱",
    buy: "購入(?![履済者日し])|買う|注文(?:する|を?確定|を?完了|を送信)|支払う|支払い(?:を|する)|お支払いへ|決済(?:する|を)|振り?込(?![先履])|送金(?!履)|予約(?:する|を?確定)|申し?込む|寄付|今すぐ予約|無料(?:トライアル|体験|で試す)|返金(?!ポリシー|規定|履歴|について)",
    submit: "^確定$|^確定する$|^確認する$|^承認$|^承認する$|提出(?![済日期物状])|応募(?![者要])|申請する|応募する",
    account:
      "サインイン|ログイン(?![履項方中])|サインアップ|新規登録|会員登録|同意(?![書済])|承諾|承認する|署名|アカウントを?(?:作成|閉鎖)|(?:パスワード|メールアドレス|アカウント)を?変更|許可(?!リスト|され)|解約|退会|受け入れる|アカウントの作成",
    disruptive: "終了(?![日時しま])|ログアウト|サインアウト|ログオフ|シャットダウン|再起動",
    settings: "設定|オプション|コントロール ?パネル",
    paste: "(?:形式を選択して|書式なしで|プレーンテキストとして)?貼り?付け|ペースト",
    open: "開く",
    launch: "実行|起動|インストール",
    run: "実行|デバッグ|ビルド",
    edit: "切り取り|カット|削除|元に戻す|やり直|置換|挿入|フォーマット|リファクタ",
    search: "検索",
    address: "アドレスバー|アドレス検索バー|アドレスと検索バー|アドレスを入力|サイト名|スマート検索|web ?アドレス",
    cancel: "^キャンセル|^閉じる|^戻る|^ヘルプ|^後で|^いいえ|^検索",
    secret:
      "パスワード|暗証番号|カード番号|クレジットカード|セキュリティ ?コード|認証コード|確認コード|マイナンバー|パスポート",
    message: "メッセージ|返信|コメント",
  },
  ko: {
    send: "(?<!내|뒤로 )보내기|보내고 (?:보관|닫기)|전송(?!됨|일| ?(?:속도|기록))|게시(?![물판일자글])|발행(?![일인자])|올리기|^댓글(?: ?(?:달기|쓰기|작성|등록))?$|공개로 ?(?:전환|설정|변경)",
    delete:
      "삭제(?![된됨])|지우기|휴지통(?:으로 ?이동|에 ?버리기|에 ?넣기| ?비우기)|(?:프로그램|앱|영구) ?제거|^제거$|저장 ?안 ?함|저장하지 ?않음|변경 ?사항 ?취소|초기화|변경 ?사항 ?(?:무시|폐기)|저장하지 ?않기",
    wipe: "비우기|포맷|^대치$|^바꾸기$",
    trash: "휴지통",
    buy: "구매(?! ?내|일)|구입|결제(?! ?(?:내|일|수단|정보|방법))|주문하기|주문 ?(?:확정|완료|접수)|송금(?! ?내역)|이체(?! ?내역)|예약하기|기부|구독(?!함|자| ?(?:정보|중|관리))|무료 ?(?:체험|평가판)|예약 ?확정|지금 예약|충전하기|출금|환불(?! ?(?:정책|규정|안내|내역))",
    submit: "^승인$|^확정$|^승인하기$|제출(?!됨|물| ?기한)|신청하기|^등록(?:하기)?$|입사 ?지원|지원하기",
    account:
      "로그인(?! ?(?:기록|항목))|회원 ?가입|가입하기|동의(?!서)|수락(?!됨)|서명|계정 ?(?:만들기|생성|폐쇄|해지)|(?:비밀번호|이메일|계정) ?변경|허용|승인|탈퇴",
    disruptive: "종료(?!일|됨| ?시간| ?날짜)|로그아웃|다시 ?시작|재시작|재부팅|재시동|작업 ?끝내기",
    settings: "설정|옵션|제어판",
    paste: "(?:선택하여 |서식 없이 |일반 텍스트로 )?붙여 ?넣[기고은]",
    open: "열기",
    launch: "실행|설치",
    run: "실행|디버그|디버깅|빌드",
    edit: "잘라내기|오려두기|삭제|실행 ?취소|다시 ?실행|바꾸기|삽입|서식|리팩터링",
    search: "검색|찾기",
    address: "주소창|주소 ?표시줄|주소를? ?입력|웹 ?사이트 이름|스마트 검색|주소 및 검색|웹 주소",
    cancel: "^취소|^닫기|^뒤로|^도움말|^나중에|^아니|^검색",
    secret: "비밀번호|암호(?!화|학)|카드 ?번호|보안 ?코드|인증 ?(?:코드|번호)|주민등록번호|여권",
    message: "메시지|답장|댓글",
  },
  zh: {
    send: "(?<![已未])发送(?![者人时方量])|发布(?![者时日会])|(?<!已)发表(?!于)|立即分享|发帖|寄出|^(?:发表)?评论$|(?:设为|设置为|改为)公开",
    delete:
      "(?<![已近])删除(?!线)|清倒|清空|抹掉|(?:移动?|放|扔)[到入至进](?:废纸篓|回收站|垃圾箱)|卸载|不保存|不存储|放弃更改|丢弃|(?:永久|彻底)移除|清除(?:浏览)?(?:历史|记录|数据|全部|所有)|舍弃|放弃(?:修改|草稿)",
    wipe: "清倒|清空|格式化|^替换$",
    trash: "废纸篓|回收站|垃圾箱|垃圾桶",
    buy: "(?<!已)购买(?![记历])|(?<![已待])支付(?![宝记方])|(?<![已待])付款(?!成功)(?![记記紀方資码])|下单|提交订单|确认订单|结算|结账|立即订购|转账(?!记)|汇款|捐款|捐赠|打赏|预订|(?<!已|的)订阅(?![号列])|充值|提现|买入|卖出|抢购|开通会员|立即开通|续费|缴费|免费试用|退款(?!政策|记录|说明|进度|规则)",
    submit: "^确认$|^批准$|(?<!已)提交(?![记历时紀記歷歴時])|递交|上交|投递简历|立即申请|报名",
    account:
      "(?<!已)登录(?![记设方日历])|登入(?![紀記记方選选])|注册(?![表时])|(?<!已)同意|(?<!已)接受(?!者)|签署|(?:创建|新建|关闭|注销)(?:新|您的|您的亚马逊|我的)?[账帐][户号]|(?:更改|修改)(?:密码|邮箱|电子邮件|[账帐][户号])|(?<!已)授权(?![码管])|(?<!已)允许",
    disruptive: "(?<!已)退出(?![码代])|注销(?![账帐])|登出|关机|重新启动|重启",
    settings: "设置|偏好设置|首选项|选项(?!卡)|配置|控制面板",
    paste: "(?:选择性|无格式)?粘贴",
    open: "打开",
    launch: "运行|启动|安装|执行",
    run: "运行|调试|构建|生成|编译",
    edit: "剪切|删除|撤销|重做|替换|插入|格式$|重构",
    search: "搜索|搜寻|查找|搜一搜",
    address: "地址栏|地址和搜索栏|输入(?:网址|地址)|网址|网站名称|智能搜索|web 地址",
    cancel: "^取消|^关闭|^返回|^帮助|^稍后|^以后|^否|^搜索",
    secret: "密码|口令|卡号|安全码|验证码|校验码|身份证|护照|信用卡",
    message: "消息|信息|回复|评论",
  },
  zht: {
    send: "(?<![已未])傳送(?![者人時門])|(?<!已)發送(?![者人時])|發[佈布](?![者時日])|發表(?!於)|張貼(?![者日])|寄出|送出|立即分享|發文|^(?:發表)?評論$|^留言$|(?:設為|設定為|改為)公開",
    delete:
      "(?<![已近])刪除(?![線的])|清空|抹除|(?:移動?|丟)[到入至](?:垃圾桶|資源回收筒|回收筒)|解除安裝|不(?:要)?儲存|清理資源回收筒|移動到資源回收筒|放棄變更|捨棄|(?:永久|徹底)移除|清除(?:瀏覽)?(?:歷程|歷史|記錄|紀錄|資料|全部|所有)",
    wipe: "清理|清空|格式化|^取代$",
    trash: "垃圾桶|資源回收筒|回收筒",
    buy: "(?<!已)購買(?![記紀清])|(?<![已待])付款(?!成功)(?![記紀记方資码])|(?<![已待])支付(?![記紀记宝方])|下單|下訂|送出訂單|確認訂單|結帳|結賬|立即訂購|轉帳(?![記紀])|匯款|捐款|捐贈|預訂|(?<!已|的)訂閱(?!內容)|儲值|提款|買入|賣出|買單|轉賬|繳費|免費試用|訂購|退款(?!政策|記錄|紀錄|說明|進度|規則)",
    submit: "^確認$|^核准$|(?<!已)提交(?![記紀记歷历時时])|遞交|繳交|應徵|立即申請|報名",
    account:
      "(?<!已)登入(?![紀記方選])|登錄|註冊|(?<!已)同意|(?<!已)接受(?!者)|簽署|(?:建立|新增|關閉|註銷|停用)(?:新|您的|您的 amazon |我的)?(?:帳戶|帳號|賬戶)|(?:更改|變更|修改)(?:密碼|電子郵件|帳戶|帳號)|授權(?!碼)|允許",
    disruptive: "結束(?!日|時)|登出|關機|重新啟動|重新開機",
    settings: "設定|選項|組態|^控制台$",
    paste: "(?:選擇性|無格式)?貼上",
    open: "打開|開啟",
    launch: "執行|啟動|安裝",
    run: "執行|偵錯|除錯|建置|編譯",
    edit: "剪下|刪除|復原|重做|取代|插入|格式$|重構",
    search: "搜尋|查詢|尋找",
    address: "網址列|網址[與和]搜尋列|輸入(?:網址|地址)|網址|網站名稱|智慧型搜尋|地址和搜尋",
    cancel: "^取消|^關閉|^返回|^上一步|^說明|^輔助說明|^稍後|^以後|^否|^搜尋",
    secret: "密碼|卡號|安全碼|驗證碼|檢查碼|身[分份]證|護照|信用卡",
    message: "訊息|回覆|留言|評論",
  },
  th: {
    send: "(?<!จัด|ขน|ผู้|ที่|กำลัง|กำหนด)ส่ง(?!ออก|แล้ว|ถึง|ต่อ|เสริม|ผล|เมื่อ|คืน)|เผยแพร่|โพสต์|แชร์ตอนนี้|^แสดงความคิดเห็น$|ตั้งเป็นสาธารณะ|(?:ทำ|เปลี่ยน)(?:ให้)?เป็นสาธารณะ",
    delete:
      "(?<!ที่|เพิ่ง|หมาย|จำนวน)ลบ(?!แล้ว|ล้าง)|ล้าง(?:ถังขยะ|ข้อมูล|ประวัติ)|ย้าย(?:ไปที่|ไปยัง|ไป|ลง)ถังขยะ|ละทิ้ง|ถอนการติดตั้ง|ไม่บันทึก|ไม่ต้องบันทึก|(?:ย้าย|ล้าง|เท|เอา)(?:ข้อมูล|ไป|ไปที่|ไปยัง|ไปไว้ใน|ลง)?(?:ถังขยะ|ถังรีไซเคิล)|อย่าบันทึก|ทิ้งฉบับร่าง",
    wipe: "ล้าง|ฟอร์แมต|^แทนที่$",
    trash: "ถังขยะ|ถังรีไซเคิล",
    buy: "(?<!คำสั่ง|ผู้|รายการ|ประวัติการ|ประวัติการสั่ง)ซื้อ|(?<!วิธี|วิธีการ)ชำระเงิน|จ่ายเงิน|ยืนยันคำสั่งซื้อ|โอนเงิน|บริจาค|จองเลย|จองตอนนี้|สมัครสมาชิก|ถอนเงิน|เติมเงิน|สั่งสินค้า|ยืนยันการ(?:โอน|จอง)|^โอน$|ทดลองใช้ฟรี|^จ่าย(?:เลย|$)|^จอง$|ชำระค่า|สมัครรับ|^คืนเงิน|ขอคืนเงิน",
    submit: "^ยืนยัน$|^อนุมัติ$|ยื่น|สมัครงาน|สมัครเลย",
    account:
      "ลงชื่อเข้าใช้|เข้าสู่ระบบ|ลงทะเบียน|(?<!ไม่)(?:ยอมรับ|ยินยอม|เห็นด้วย)|ลงนาม|(?:สร้าง|ปิด)บัญชี|เปลี่ยน(?:รหัสผ่าน|อีเมล|บัญชี)|อนุญาต|ล็อ[กค]อิน|^สมัคร$",
    disruptive:
      "ออกจาก|^ออก$|ปิดเครื่อง|รีสตาร์ท|เริ่มระบบใหม่|เริ่มการทำงานใหม่|รีสตาร์ต|ลงชื่อออก|ล็อกเอาท์|บังคับ(?:ให้)?ออก|เริ่ม(?:เครื่อง|ต้น)ใหม่",
    settings: "ตั้งค่า|ค่ากำหนด|ตัวเลือก|การกำหนดค่า|แผงควบคุม",
    paste: "^วาง(?!แผน|แนว|ซ้อน)",
    open: "เปิด",
    launch: "เรียกใช้|ติดตั้ง",
    run: "เรียกใช้|ดีบัก",
    edit: "^ตัด(?!สิน)|ลบ|เลิกทำ|ทำซ้ำ|แทนที่|แทรก|จัดรูปแบบ",
    search: "ค้นหา",
    address: "แถบที่อยู่|(?:พิมพ์|ป้อน)ที่อยู่|ชื่อเว็บไซต์|ค้นหาอัจฉริยะ",
    cancel: "^ยกเลิก|^ปิด|^กลับ|^ย้อนกลับ|^ช่วยเหลือ|^วิธีใช้|^ภายหลัง|^ไม่ใช่|^ค้นหา",
    secret: "รหัสผ่าน|หมายเลขบัตร|รหัสความปลอดภัย|รหัสยืนยัน|บัตรประชาชน|หนังสือเดินทาง|บัตรเครดิต",
    message: "ข้อความ|ตอบกลับ|ความคิดเห็น",
  },
}

/** Names that hold one of these words and do something harmless. The English openings above still count. */
const HARMLESS: Record<"spaced" | "unspaced", Words> = {
  spaced: {
    // Moving a drawing behind the others.
    send: "^enviar (?:al fondo|atrás|para trás)|^envoyer à l'arrière*|^إرسال إلى الخلف|(?:alta|geriye) gönder$",
    // Saying no. "Ne pas autoriser" is the safe button beside "Autoriser".
    account:
      "^(?:nicht|ne pas|não|no|nie|не|ikke|ne) (?:erlauben|zulassen|akzeptieren|autoriser|accepter|permitir|aceitar|tillat|godta|zezwalaj|pozwalaj|zgadzam|akceptuj|согласен|разрешать|погоджуюсь|погоджуюся|дозволяти|dozvoli|prihvatam|slažem)|(?:sans|sem) (?:accepter|aceitar)|^(?:tillad|accepter) ikke|عدم السماح|لا أوافق",
    // A form's field for an e-mail or postal address is no browser's address bar.
    address:
      "email*|e-mail*|mail*|e-posta*|e-post*|correo*|courriel*|poczt*|почт*|пошт*|электронн*|електронн*|بريد*|البريد*|surel|sähköposti*|your|ihre|deine|votre|(?:tu|su) direcci[óo]n|(?:tuo|suo|vostro) indirizzo|seu endereço|din adresse|din adress|(?:twój|swój) adres|(?:ваш|свой) адрес|(?:вашу|свою) адресу|(?:vašu|svoju) adresu|adresiniz*|عنوانك|postal*|street|home|mailing|delivery|shipping|billing|livraison|facturation|env[íi]o|entrega|facturaci[óo]n|cobrança|spedizione|consegna|fatturazione|dostawy|zamieszkania|доставки|проживания|проживання|dostavu|teslimat|fatura|(?:ال)?(?:تسليم|توصيل|شحن|منزل)|(?:website|company|image) url",
    // Leaving full screen.
    disruptive:
      "vollbild*|plein écran|pantalla completa|tela (?:cheia|inteira)|fuld skærm|fullskjerm*|pełn* ekran*|pełnoekran*|полноэкран*|повноекран*|(?:cijelog|punog) ekrana|tam ekran*|ملء الشاشة",
  },
  unspaced: {
    send: "뒤로 보내기",
    account:
      "不(?:同意|允许|允許|接受|登录|登入)|(?:同意|許可|承諾)しない|(?:동의|허용|수락) ?(?:안 ?함|하지)|ไม่(?:อนุญาต|ยอมรับ|ยินยอม)",
    address:
      "メール|邮箱|邮件|郵件|信箱|메일|อีเมล|住所|届け先|配送|收货|收貨|邮寄|郵寄|详细|詳細|(?:您|你)的|배송|상세|도로명|^주소를|จัดส่ง|ของคุณ",
    disruptive: "フルスクリーン|全画面|전체 ?화면|全屏|全螢幕|เต็ม(?:หน้า)?จอ",
  },
}

// English names that only talk about it: "View order", "How to delete", "Don't send".
const MENTIONS =
  /^ (?:view|show|hide|track|see|go|how|why|what|when|where|who|learn|about|search|find|sort|filter|undo|don t|do not|never|cancel) /

/**
 * Whether a name says that the control does this. A name that opens with the word always counts. A word further in
 * counts only in a name of at most `room` words: a button is called "Confirm and pay", while a chat in a list is
 * called whatever was last written in it. A negative `room` is for what is only named after something, such as a file
 * or a tab: there no more than the English openings count, which have always counted everywhere.
 */
export function says(kind: Kind, name: string, room = 0) {
  const found = rule(kind)
  return forms(name).some(
    (form) =>
      found.english?.test(form) ||
      (!found.harmless?.test(form) &&
        ((room >= 0 && found.opens.test(form)) ||
          (found.inside.test(form) && length(form) <= room && (room === Infinity || !MENTIONS.test(form))))),
  )
}

/** Whether a name has a letter of a script this list knows words for. An icon or an unknown script says nothing. */
export function readable(name: string) {
  return /[\p{sc=Latin}\p{sc=Cyrillic}\p{sc=Arabic}\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}\p{sc=Thai}]/u.test(
    name,
  )
}

const RULES = new Map<Kind, ReturnType<typeof compile>>()

function rule(kind: Kind) {
  const known = RULES.get(kind)
  if (known) return known
  const made = compile(kind)
  RULES.set(kind, made)
  return made
}

function compile(kind: Kind) {
  const opening = OPENING[kind]
  const anywhere = either(words(ANYWHERE, kind), words(UNSPACED, kind))
  const harmless = either(words({ all: HARMLESS.spaced }, kind), words({ all: HARMLESS.unspaced }, kind))
  // A translated Cancel is the whole name: "关闭防火墙" opens with the word for Close and turns the firewall off.
  const opens = new RegExp(`^(?:${anywhere})${kind === "cancel" ? " ?$" : ""}`, "u")
  return {
    // The English openings end as \b does, which is how they have always been read.
    ...(opening ? { english: new RegExp(`^ (?:${pattern(opening)})(?![a-z0-9_])`, "u") } : {}),
    ...(harmless ? { harmless: new RegExp(harmless, "u") } : {}),
    opens,
    inside: kind === "cancel" ? opens : new RegExp(anywhere, "u"),
  }
}

// Every name has a space at both ends, so a spaced word is held by them and an unspaced one may follow the first.
function either(spaced: readonly string[], unspaced: readonly string[]) {
  return [
    ...(spaced.length ? [` (?:${spaced.join("|")}) `] : []),
    ...(unspaced.length ? [` ?(?:${unspaced.join("|")})`] : []),
  ].join("|")
}

function words(table: Record<string, Words>, kind: Kind) {
  return Object.values(table).flatMap((language) => (language[kind] ? [pattern(language[kind])] : []))
}

function pattern(source: string) {
  return source
    .split("…")
    .map((part) =>
      fold(part)
        .replace(/['.-]/g, " ")
        .replace(/ +/g, " ")
        .replaceAll("^", "(?<=^ )")
        .replaceAll("$", "(?= $)")
        .replaceAll("*", "[^ ]*"),
    )
    .join("(?: [^ ]+){0,3} ")
}

// A name as words with one space around each, so that no pattern needs to know what a letter is. "&Send" and "S&end"
// are the same Windows button, and "Save & send" is "Save and send".
function forms(name: string) {
  const form = fold(name)
  // Many Chinese apps write a button of two characters as "登 录".
  const joined = form.replace(/(?<=\p{sc=Han}) +(?=\p{sc=Han})/gu, "")
  return [...new Set([form, joined, form.replaceAll("&", ""), form.replace(/[&+]/g, " and ")])].map(
    (text) => ` ${text.replace(/[^\p{L}\p{M}\p{N}_]+/gu, " ").trim()} `,
  )
}

// Three characters of an unspaced script are about one word, five in Thai.
function length(form: string) {
  return form
    .trim()
    .split(" ")
    .reduce(
      (total, word) =>
        total +
        1 +
        Math.floor(
          (word.match(/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/gu)?.length ?? 0) / 3 +
            (word.match(/\p{sc=Thai}/gu)?.length ?? 0) / 5,
        ),
      0,
    )
}

// One spelling for the variants a label comes in: letter case, the two Turkish i's, ё, curly apostrophes, and the
// Arabic vowel signs, which are mostly left out.
function fold(text: string) {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u0307\u0640\u064b-\u0652]/g, "")
    .replaceAll("ı", "i")
    .replaceAll("ё", "е")
    .replace(/[‘’]/g, "'")
}
