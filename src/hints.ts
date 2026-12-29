/**
 * Plain-language next steps for common adapter and vehicle errors, in English and Japanese. Most people using obd2-mcp are
 * car owners, not IT specialists: an error such as "UNABLE TO CONNECT" should come with something they can do next. The
 * original error text is always kept; a next step is only added when it is known.
 */
type Lang = "en" | "ja";
/** A text that is the same in a chat and in a terminal, or one that differs. In a terminal nobody is there to ask, and a command connects anew each time. */
type Text = string | ((chat: boolean) => string);

interface Step {
  when: RegExp;
  /** In a chat an AI reads it, puts it into the words of the owner and can call the tools that it names. Without `en`, the error itself says in English what to do. */
  en?: Text;
  ja: Text;
  /** On a page in a browser the owner reads it as it is: short, first things first, without words from the inside (tool, server, terminal, port). */
  page: Record<Lang, string>;
}

const RECONNECT: Record<Lang, (chat: boolean) => string> = {
  en: chat => chat
    ? "Then ask Claude to reconnect (the reconnect tool); no restart is needed. If that fails, unplug the adapter for a few seconds, plug it back in and reconnect again. After that, restart the server (in Claude Desktop, turn the obd2-mcp extension off and on)."
    : "Then run the command again. If that fails, unplug the adapter for a few seconds, plug it back in and try once more.",
  ja: chat => chat
    ? "そのあと、Claudeに再接続を頼んでください（reconnectツール。再起動は要りません）。だめなら、アダプタを数秒抜いて挿し直し、もう一度再接続します。それでもだめなら、サーバーを再起動してください（Claude Desktopでは、obd2-mcpの拡張機能を一度オフにしてからオンにします）。"
    : "そのあと、もう一度コマンドを実行してください。だめなら、アダプタを数秒抜いて挿し直し、もう一度試してください。",
};

const STOPPED_ANSWERING = /Timeout waiting for adapter response|Adapter connection is unusable|adapter connection closed|ECONNRESET|ECONNABORTED|EPIPE|Bluetooth LE adapter (?:is not connected|did not accept)|device has been lost/i;
/** Whether a text, or a result as JSON, says that the connection broke. A page gets this as a code: see Reason in read-car.ts. */
export const connectionBroke = (text: string): boolean => STOPPED_ANSWERING.test(text);

const BLE_STOPPED: Step = {
  when: STOPPED_ANSWERING,
  en: chat => `The Bluetooth LE adapter stopped answering. Check that the ignition is on, that the adapter is close to the computer, and that no phone app is connected to it. Do not pair it in the Bluetooth settings. ${RECONNECT.en(chat)}`,
  ja: chat => `Bluetooth LEのアダプタが応答しなくなりました。イグニッションがONか、アダプタがパソコンの近くにあるか、スマートフォンのアプリがつながっていないかを確かめてください。Bluetoothの設定ではペアリングしないでください。${RECONNECT.ja(chat)}`,
  page: {
    en: "The adapter stopped answering. Check that the ignition is on, that the adapter is close by, and that no other app is connected to it. Then connect again. Do not pair it in the Bluetooth settings. While it reads, keep this page open and the screen on.",
    ja: "アダプタが応答しなくなりました。イグニッションがONか、アダプタが近くにあるか、ほかのアプリがつながっていないかを確かめて、もう一度つないでください。Bluetoothの設定ではペアリングしないでください。読み取りの間は、このページを開いたまま、画面を消さないでください。",
  },
};

const PART_LOST: Omit<Step, "when"> = {
  en: "A part of the car's answer was lost on the way to this computer, so it is not shown. This says nothing about the car. Read again. If it keeps happening, push the adapter in fully and, with Bluetooth, move the computer closer to it.",
  ja: "車の答えの一部が、このパソコンに届く途中で失われたため、表示しません。車の状態とは関係ありません。もう一度読んでください。同じことが続くときは、アダプタを奥まで挿し、Bluetoothならパソコンをアダプタに近づけてください。",
  page: {
    en: "A part of the car's answer was lost on the way, so it is not shown. This says nothing about the car. Try again. If it keeps happening, push the adapter in fully and stay close to it.",
    ja: "車の答えの一部が途中で失われたため、表示しません。車の状態とは関係ありません。もう一度試してください。同じことが続くときは、アダプタを奥まで挿し、近くで読み取ってください。",
  },
};

const NOT_AN_ADAPTER: Step["page"] = {
  en: "This device answers, but not like an OBD-II adapter. Connect again and choose another one: adapters are often called OBDII or V-LINK. If this is your adapter, try once more; if that fails too, it cannot be used here.",
  ja: "この機器は応答しましたが、OBD-IIアダプタの答え方ではありません。もう一度つなぎ、別の機器を選んでください。アダプタの名前は「OBDII」や「V-LINK」が多いです。これがアダプタなら、もう一度試してください。それでもだめなら、ここでは使えません。",
};

export const STEPS: Step[] = [
  {
    when: /asked for more time/i,
    en: "A control module of the car was still working on its answer when the adapter stopped waiting for it. This is not a fault, and it says nothing about the codes. Leave the ignition ON, wait a few seconds and read again. If it always happens, this adapter does not wait long enough for this car: try another one, or ask a workshop.",
    ja: "車の制御ユニットがまだ答えを用意しているうちに、アダプタが待つのをやめました。故障ではありません。コードがあるかどうかは、これでは分かりません。イグニッションをONにしたまま数秒待って、もう一度読んでください。いつもこうなるときは、このアダプタの待ち時間がこの車には短すぎます。別のアダプタを試すか、整備工場に相談してください。",
    page: {
      en: "The car was still working on its answer when the adapter stopped waiting. That is no fault. Leave the ignition on, wait a few seconds and try again. If it always happens, this adapter does not suit this car.",
      ja: "車が答えを用意しているうちに、アダプタが待つのをやめました。故障ではありません。イグニッションをONにしたまま数秒待って、もう一度試してください。いつもこうなるときは、このアダプタはこの車に合っていません。",
    },
  },
  {
    when: /UNABLE TO CONNECT|BUS INIT/i,
    en: "The adapter is working but could not talk to the car. Turn the ignition ON (the engine can stay off, or idle outdoors), push the adapter fully into the OBD-II port, wait a few seconds and try again. If that does not help, this adapter and car may not work together. Or the car does not answer the usual requests, like many electric cars, some of the newest cars (their newer standard, SAE J1979-2, is not supported yet) and some sold in Japan before about 2008. Codes may still be stored: a workshop can read them.",
    ja: "アダプタは動いていますが、車と通信できませんでした。イグニッションをONにし（エンジンは止めたまま、または屋外でアイドリング）、アダプタをOBD-IIポートの奥まで挿し、数秒待って、もう一度試してください。それでもだめなら、このアダプタと車の組み合わせが合わないのかもしれません。普通の問い合わせに答えない車もあります。多くの電気自動車、一部の最新の車（新しい規格のSAE J1979-2には未対応です）、おおむね2008年より前の国内向けの車の一部です。それでもコードが記録されていることがあり、整備工場なら読めます。",
    page: {
      en: "The adapter works, but it hears no car. Switch the ignition on, push the adapter in fully and try again. With a start button: press it without touching the brake until the warning lights come on. Some cars never answer, such as many electric cars and some older ones sold in Japan. A workshop can still read those.",
      ja: "アダプタは動いていますが、車から返事がありません。イグニッションをONにし、アダプタを奥まで挿して、数秒待ってからもう一度試してください。スタートボタンの車は、ブレーキを踏まずに、警告灯がつくまでボタンを押します（1〜2回）。多くの電気自動車や、古い国内向けの車の一部のように、答えない車もあります。その場合も、整備工場なら読めます。",
    },
  },
  {
    when: /does not support "010[01]"/i,
    en: "The car answered, but it refuses the request that every car with the usual OBD-II supports. It may be an electric car or one of the newest cars, whose newer standard (SAE J1979-2) is not supported yet. This says nothing about trouble codes: a workshop can read them.",
    ja: "車は応答しましたが、普通のOBD-IIの車ならどれも答える問い合わせを拒みました。電気自動車か、最新の車（新しい規格のSAE J1979-2には未対応です）かもしれません。故障コードがあるかどうかは分かりません。整備工場なら読めます。",
    page: {
      en: "The car answers, but not to the usual questions. It may be an electric car or one of the newest cars, which cannot be read here yet. This says nothing about trouble codes: a workshop can read them.",
      ja: "車は応答しましたが、普通の問い合わせには答えません。電気自動車か最新の車かもしれず、ここではまだ読めません。故障コードがあるかどうかは分かりません。整備工場なら読めます。",
    },
  },
  {
    when: /STOPPED/, // in capitals: "The report was stopped" is something else
    en: "The adapter was interrupted before the car had answered. Just try again.",
    ja: "車が答える前に、読み取りが中断されました。もう一度試してください。",
    page: { en: "The adapter was interrupted before the car had answered. Just try again.", ja: "車が答える前に、読み取りが中断されました。もう一度試してください。" },
  },
  {
    when: /(?:CAN|BUS|DATA|FB|RX) ERROR|BUS BUSY/i,
    en: chat => `The adapter and the car could not exchange clean data. Make sure the ignition is ON and try again. If it keeps happening, unplug the adapter, push it back in fully and ${chat ? "ask Claude to reconnect" : "run the command again"}; after that, try another adapter.`,
    ja: chat => `アダプタと車の間で、データを正しくやり取りできませんでした。イグニッションがONになっているか確かめて、もう一度試してください。同じことが続くときは、アダプタを抜いて奥まで挿し直し、${chat ? "Claudeに再接続を頼んでください" : "もう一度コマンドを実行してください"}。それでもだめなら、別のアダプタを試してください。`,
    page: {
      en: "The adapter and the car could not understand each other. Make sure the ignition is on and try again. If it keeps happening, unplug the adapter, push it back in fully and try once more.",
      ja: "アダプタと車の間で、データを正しくやり取りできませんでした。イグニッションがONになっているか確かめて、もう一度試してください。同じことが続くときは、アダプタを抜いて奥まで挿し直してから試してください。",
    },
  },
  {
    when: /NO DATA/i,
    en: "The car did not answer this request. Make sure the ignition is ON. If it still has no data, this car may not support this reading; that does not mean the result is clean.",
    ja: "車がこの問い合わせに答えませんでした。イグニッションがONになっているか確かめてください。それでも答えないときは、この車がこの読み取りに対応していないのかもしれません。「異常なし」という意味ではありません。",
    page: {
      en: "The car did not answer. Make sure the ignition is on and try again. If it stays silent, it may not offer this reading; that does not mean that all is well.",
      ja: "車から返事がありませんでした。イグニッションがONになっているか確かめて、もう一度試してください。それでも返事がないときは、この車がこの読み取りに対応していないのかもしれません。「異常なし」という意味ではありません。",
    },
  },
  {
    when: STOPPED_ANSWERING,
    en: chat => `The adapter stopped answering. If the ignition was switched off, turn it ON again. Check that the adapter is plugged in and its light is on; for Bluetooth, that it is still paired and close to the computer. ${RECONNECT.en(chat)}`,
    ja: chat => `アダプタが応答しなくなりました。イグニッションを切ったのなら、もう一度ONにしてください。アダプタが挿さっていて、ランプがついているか確かめてください。Bluetoothなら、ペアリングされていて、パソコンの近くにあるかも確かめてください。${RECONNECT.ja(chat)}`,
    page: {
      en: "The adapter stopped answering. Check that the ignition is on, that the adapter is plugged in and its light is on, and that it is close by. Then connect again. If that fails, unplug it for a few seconds, plug it back in and load this page again. While it reads, keep this page open and the screen on.",
      ja: "アダプタが応答しなくなりました。イグニッションがONか、アダプタが挿さっていてランプがついているか、近くにあるかを確かめて、もう一度つないでください。だめなら、アダプタを数秒抜いて挿し直し、このページを読み込み直してください。読み取りの間は、このページを開いたまま、画面を消さないでください。",
    },
  },
  {
    when: /ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|Timed out after \d+ ms connecting to the adapter/i,
    en: chat => `Could not reach the WiFi adapter. This computer must be on the adapter's own WiFi network (often named OBDII or WiFi_OBDII).${chat ? " That network usually has no internet, and Claude cannot answer without it: before joining, set up a second internet connection, for example a phone connected by USB cable (this has not been tested), or read the car with obd2-mcp --report in a terminal and ask about it later (docs/adapters.md says how)." : ""} Then check the address, commonly tcp:192.168.0.10:35000.`,
    ja: chat => `WiFiアダプタにつながりませんでした。このパソコンを、アダプタ自身のWiFi（OBDIIやWiFi_OBDIIという名前が多い）につないでください。${chat ? "そのWiFiからは普通インターネットにつながらず、Claudeはインターネットがないと答えられません。つなぐ前に、別のインターネット接続（たとえばUSBケーブルでつないだスマートフォン。未検証）を用意するか、ターミナルの obd2-mcp --report で車を読んで、後で聞いてください（方法は docs/adapters.md にあります）。" : ""}次に、アドレスを確かめてください。多くは tcp:192.168.0.10:35000 です。`,
    page: {
      en: "A page in a browser cannot reach a WiFi adapter. Use one with USB or Bluetooth.",
      ja: "ブラウザーのページからは、WiFiのアダプタにつなげません。USBかBluetoothのアダプタを使ってください。",
    },
  },
  {
    when: /Adapter rejected AT\w+: \?/i,
    en: "The adapter does not know a command that obd2-mcp needs for this, as some low-cost copies do not, or the command was damaged on the way. Try once more. If it happens again, the reason is the adapter and not the car: this does not work with it, and searching for the adapter again does not help.",
    ja: "obd2-mcpに必要なコマンドをアダプタが知らないか（安い互換品の一部がそうです）、コマンドが正しく届きませんでした。もう一度試してください。また同じなら、原因は車ではなくアダプタです。このアダプタではこの読み取りはできず、アダプタを探し直しても変わりません。",
    page: {
      en: "This adapter does not seem to have everything that is needed here, like some low-cost copies. Try once more. If it happens again, the reason is the adapter and not the car.",
      ja: "このアダプタには、ここで必要な機能が足りないようです。安い互換品の一部がそうです。もう一度試してください。また同じなら、原因は車ではなくアダプタです。",
    },
  },
  {
    when: /Adapter rejected AT/i,
    en: chat => `The device on this port answered, but not like an ELM327 adapter. It may be the wrong port: ${chat ? "ask to find the adapter (find_adapter), or check list_serial_ports. If find_adapter has already named this device" : "look at obd2-mcp --list-ports. If the program has found this device by itself"}, try once more; if that fails too, obd2-mcp cannot use it, and searching again does not help.`,
    ja: chat => `このポートの機器は応答しましたが、ELM327アダプタの答え方ではありません。ポートが違うのかもしれません。${chat ? "アダプタを探すよう頼むか（find_adapter）、list_serial_ports で確かめてください。find_adapterがこの機器を見つけていたときは" : "obd2-mcp --list-ports で確かめてください。プログラムが自分でこの機器を見つけていたときは"}、もう一度試してください。それでもだめなら、obd2-mcpでは使えず、探し直しても変わりません。`,
    page: NOT_AN_ADAPTER,
  },
  {
    when: /Invalid adapter identity|^Not an ELM327 adapter/i,
    en: chat => `The device on this port answered, but not like an ELM327 adapter. It may be the wrong port: ${chat ? "ask to find the adapter again (find_adapter), or check list_serial_ports" : "look at obd2-mcp --list-ports"}.`,
    ja: chat => `このポートの機器は応答しましたが、ELM327アダプタの答え方ではありません。ポートが違うのかもしれません。${chat ? "アダプタをもう一度探すよう頼むか（find_adapter）、list_serial_ports で確かめてください" : "obd2-mcp --list-ports で確かめてください"}。`,
    page: NOT_AN_ADAPTER,
  },
  {
    when: /VIN response/i,
    en: "The car's answer is neither a complete VIN nor a chassis number in its usual form, so it is not shown. Read again. If that does not help, this car has no number stored or writes it in another way: take it from the registration document. A setup report with this error text would help; the text shows only the form of the answer, not the number.",
    ja: "車の答えは、完全なVINでも普通の形の車台番号でもないため、表示しません。もう一度読んでください。それでもだめなら、この車は番号を記録していないか、別の形で書いています。車検証で確かめてください。このエラーの文を使用報告に書いてもらえると助かります。文には答えの形だけが入り、番号は入りません。",
    page: {
      en: "The car's answer is not a complete VIN or chassis number, so it is not shown. Try again, or take the number from the registration document.",
      ja: "車の答えは、完全なVINや車台番号ではないため、表示しません。もう一度試すか、車検証で確かめてください。",
    },
  },
  {
    // The older protocols number the lines of a VIN (490201... | 490202...). The same number twice: two modules.
    when: /Ambiguous or invalid response to "0902": (?:.* \| )?(49 ?02 ?\d\d).* \| \1/i,
    en: "More than one control module of the car sent the VIN or chassis number, and the answer does not show which line is whose. This is not a fault of the car. Read the trouble codes once (read_dtcs): obd2-mcp then knows that this car has several control modules. After that, read the number again. If that does not help, take it from the registration document.",
    ja: "車の複数の制御ユニットがVINか車台番号を送り、どの行がどのユニットのものか分かりません。車の故障ではありません。一度、故障コードを読んでください（read_dtcs）。この車に制御ユニットが複数あることが、obd2-mcpに分かります。そのあと、もう一度番号を読んでください。それでもだめなら、車検証で確かめてください。",
    page: {
      en: "Several control units of the car sent their number at once. That is no fault of the car. Take the number from the registration document.",
      ja: "車の複数の制御ユニットが、同時に番号を送りました。車の故障ではありません。番号は車検証で確かめてください。",
    },
  },
  {
    // Two lines that begin with the same answer code (4101... | 4101...), or two answers of which one takes several lines.
    when: /Ambiguous (?:or invalid response to "(?!0902)[^"]*": (4[\dA-F]{1,3})[\dA-F ]* \| \1|multi-frame response to "[^"]*": more than one answer)/i,
    en: "More than one control module of the car answered this request, for example the engine and the automatic transmission, but the answer does not show which line is whose, and obd2-mcp does not mix them. This is not a fault of the car. Readings that only the engine answers still work, for example rpm (read_live_data). For the others, use another adapter or ask a workshop.",
    ja: "エンジンと自動変速機など、車の複数の制御ユニットがこの問い合わせに答えましたが、どの行がどのユニットのものか分からないため、obd2-mcpは混ぜて表示しません。車の故障ではありません。エンジンだけが答える項目、たとえば回転数（read_live_data）は読めます。ほかの項目は、別のアダプタを使うか、整備工場に相談してください。",
    page: {
      en: "Several control units of the car answered at once, and this adapter does not show which answer is whose. That is no fault of the car. Use another adapter, or ask a workshop.",
      ja: "車の複数の制御ユニット（エンジンや変速機など）が同時に答え、このアダプタでは、どれがどのユニットの答えか分かりません。車の故障ではありません。別のアダプタを使うか、整備工場に相談してください。",
    },
  },
  {
    when: /^(?:Incomplete |Invalid frame sequence|Invalid response to "[^"]*": (?!Unexpected|More than one)|Ambiguous DTC response|Ambiguous multi-frame response|Ambiguous or invalid response to "0902")|a line does not name its control module/i,
    ...PART_LOST,
  },
  {
    when: /\d+ control modules answered/i,
    en: chat => `More than one control module of the car answered this request, and their addresses and answers do not show which one is the engine, so obd2-mcp does not choose. This is not a fault of the car or the adapter. ${chat ? "If the adapter was in another car before, call reconnect and read again. read_dtcs still shows the codes of every module." : "The codes of every module can be read all the same."} For the other readings, use another scan tool or ask a workshop.`,
    ja: chat => `車の複数の制御ユニットがこの問い合わせに答えましたが、アドレスと答えからは、どれがエンジンか分かりません。そのためobd2-mcpは選びません。車やアダプタの故障ではありません。${chat ? "このアダプタを別の車で使ったあとなら、reconnectで再接続して、もう一度読んでください。すべてのユニットのコードは、read_dtcsで読めます。" : "すべてのユニットのコードは、それでも読めます。"}ほかの項目は、別の診断機を使うか、整備工場に相談してください。`,
    page: {
      en: "Several control units of the car answered, and nothing shows which one is the engine. That is no fault. The trouble codes of all of them can still be read. For the other values, ask a workshop.",
      ja: "車の複数の制御ユニット（エンジンや変速機など）が答え、どれがエンジンか分かりません。故障ではありません。故障コードは、すべてのユニットの分を読めます。ほかの値は、整備工場に相談してください。",
    },
  },
  {
    when: /Not every control module could be read/i,
    en: "The answer of a control module cannot be used, so the codes of this car are not complete. Read them again. What the other modules said is listed under modules.",
    ja: chat => `制御ユニットの1つの答えが使えないため、この車のコードは一部が欠けています。もう一度読んでください。ほかのユニットの答えは、${chat ? "modules" : "レポートの「制御ユニットごとの応答」"}にあります。`,
    page: {
      en: "One control unit of the car gave no usable answer, so the trouble codes are not complete. Try again. What the others said is in the report.",
      ja: "車の制御ユニット（エンジンや変速機など）の1つの答えが使えないため、故障コードは一部が欠けています。もう一度試してください。ほかのユニットの答えは、レポートにあります。",
    },
  },
  {
    when: /a second read (?:with headers )?did not match/i,
    en: "The car did not give the same answer twice, for example because one control module stayed silent. Read again.",
    ja: "2回たずねましたが、車の答えが同じではありませんでした。たとえば、制御ユニットの1つが答えなかったのかもしれません。もう一度読んでください。",
    page: { en: "The car did not give the same answer twice. Try again.", ja: "2回たずねましたが、車の答えが同じではありませんでした。もう一度試してください。" },
  },
  // The answer to 0105 begins with 4105: then only its end is missing. And 1057B or 41057 is no whole answer to any request.
  { when: /Unexpected response to "0([\dA-F]+)": 4\1/i, ...PART_LOST },
  { when: /Unexpected (?:response|answer) (?:to|from) [^:]*: (?!7F|4[1-9A](?: ?[\dA-F]{2})+$)[\dA-F ]+$/i, ...PART_LOST },
  {
    // For example 410C... as the answer to 0105. After one prompt too many, every answer is that to the request before.
    // A refusal (7F...) is an answer to the request itself.
    when: /Unexpected (?:response|answer) (?:to|from) [^:]*: (?!7F|\(empty)/i,
    en: chat => `The adapter's answer does not fit the request, so it is not used. Perhaps its answers have got out of step. ${chat ? "Ask Claude to reconnect (the reconnect tool), then read again" : "Run the command again"}. If it keeps happening, try another adapter.`,
    ja: chat => `アダプタの答えが問い合わせと合わないため、表示しません。答えの順番がずれたのかもしれません。${chat ? "Claudeに再接続を頼み（reconnectツール）、もう一度読んでください" : "もう一度コマンドを実行してください"}。同じことが続くときは、別のアダプタを試してください。`,
    page: {
      en: "The adapter's answer does not fit the question, so it is not used. Connect again. If it keeps happening, try another adapter.",
      ja: "アダプタの答えが問い合わせと合わないため、表示しません。もう一度つないでください。同じことが続くときは、別のアダプタを試してください。",
    },
  },
];

/** For what nobody has foreseen. On a page something always has to stand there. */
const UNKNOWN: Step["page"] = {
  en: "That did not work. Unplug the adapter, plug it back in, load this page again and try once more.",
  ja: "うまくいきませんでした。アダプタを抜いて挿し直し、このページを読み込み直して、もう一度試してください。",
};
const CANNOT_OPEN: Step["page"] = {
  en: "Could not connect to the adapter. Perhaps another app or another page is using it, or it is not plugged in. Close the others, check the adapter and the ignition, and connect again.",
  ja: "アダプタにつながりませんでした。ほかのアプリやページが使っているか、アダプタが挿さっていないのかもしれません。ほかのアプリやページを閉じ、アダプタとイグニッションを確かめて、もう一度つないでください。",
};
const BLE_NOT_REACHED: Step["page"] = {
  en: "The adapter could not be reached. Check that it is plugged in, that the ignition is on, and that no other app is connected to it. Stay close to it and connect again. Do not pair it in the Bluetooth settings.",
  ja: "アダプタにつながりませんでした。アダプタが挿さっているか、イグニッションがONか、ほかのアプリがつながっていないかを確かめ、近くでもう一度つないでください。Bluetoothの設定ではペアリングしないでください。",
};

/** These errors say in English what to do (serial and Bluetooth LE connections, missing packages). */
export const WITH_ADVICE: Step[] = [
  {
    when: /Could not open serial:.*(?:permission denied|EACCES)/i,
    ja: "このポートを使う権限がありません。Linuxでは、ユーザーをシリアルポート用のグループ（たとえば dialout）に追加して、サインインし直してください。",
    page: CANNOT_OPEN,
  },
  {
    when: /Could not open serial:.*(?:access denied|resource busy|EBUSY|in use)/i,
    ja: "ほかのプログラムがこのポートを使っているのかもしれません。ほかの診断アプリやシリアル通信のアプリを閉じて、もう一度試してください。",
    page: CANNOT_OPEN,
  },
  {
    when: /Could not open serial:/i,
    ja: "アダプタのポートを開けませんでした。アダプタが挿さっているか、Bluetoothならペアリングされているかを確かめてください。ポートの名前は obd2-mcp --list-ports で分かります。",
    page: CANNOT_OPEN,
  },
  {
    when: /"serialport" package is not installed/i,
    ja: "USBとBluetooth（クラシック）のアダプタに必要な「serialport」パッケージが入っていません。obd2-mcpをインストールし直すか、WiFiのアダプタを使ってください。",
    page: UNKNOWN,
  },
  {
    when: /Bluetooth LE needs the "|"dbus-next" package/i,
    ja: "Bluetooth LEのアダプタには、追加のパッケージが必要です。入れ方は docs/adapters.md にあります。何も入れずに読むなら、ブラウザーのページ https://shoka-jp.github.io/automotive-ai-skills/tools/obd2-reader.ja.html を、WindowsかmacOSのChromeかEdge、またはAndroidのChromeで開いてください（iPhoneでは使えません。LinuxのChromeでは特別な設定が必要です）。アダプタはペアリングしないでください。本物のアダプタでは、まだだれも試していません。",
    page: UNKNOWN,
  },
  {
    when: /No known serial layout on this Bluetooth LE device/i,
    ja: "このBluetooth LE機器は、obd2-mcpの知っているアダプタではないため、何も送っていません。ELM327アダプタなら、名前と、エラーの原文にあるサービスを知らせてもらえると助かります。",
    page: {
      en: "This is no adapter that can be used here, so nothing was sent to it. Connect again and choose another device: adapters are often called OBDII or V-LINK. If this is your adapter, it may have classic Bluetooth, too: pair it in the settings, then connect it as a paired one.",
      ja: "この機器は、ここで使えるアダプタではないため、何も送っていません。もう一度つなぎ、別の機器を選んでください。アダプタの名前は「OBDII」や「V-LINK」が多いです。これがアダプタなら、Bluetooth（クラシック）にも対応しているかもしれません。設定でペアリングして、ペアリング済みのアダプタとしてつないでください。",
    },
  },
  {
    when: /^Bluetooth is off, missing/i,
    ja: "Bluetoothがオフか、このパソコンにないか、このプログラムに使う許可がありません。Bluetoothをオンにし、システムの設定でBluetoothの許可を確かめて、もう一度試してください。",
    page: BLE_NOT_REACHED,
  },
  {
    when: /Bluetooth LE adapter was not found nearby|Could not (?:connect to the|search for|start) Bluetooth LE|connecting to the Bluetooth LE adapter/i,
    ja: "Bluetooth LEのアダプタにつながりませんでした。アダプタが挿さっていて、イグニッションがONで、パソコンの近くにあり、スマートフォンのアプリがつながっていないことを確かめて、もう一度試してください。Bluetoothの設定ではペアリングしないでください。",
    page: BLE_NOT_REACHED,
  },
];

/** What only a page meets: the words of the browser (Chromium 159), and those of web.ts and read-car.ts. */
export const ON_A_PAGE: Array<Pick<Step, "when" | "page">> = [
  {
    when: /^The (?:report|check) was stopped/,
    page: { en: "You stopped the reading, so there is no result. You can start again at any time.", ja: "読み取りを中止したため、結果はありません。いつでもやり直せます。" },
  },
  {
    when: /No port selected|User cancelled the requestDevice/i,
    page: {
      en: "No adapter was chosen. Connect again and choose yours: it is often called OBDII or V-LINK. If it is not in the list, plug it in and switch the ignition on. An adapter with classic Bluetooth has to be paired in the settings first, one with Bluetooth LE (often sold for iPhones) must not be.",
      ja: "アダプタが選ばれませんでした。もう一度つないで、アダプタを選んでください。名前は「OBDII」や「V-LINK」が多いです。一覧にないときは、アダプタを挿して、イグニッションをONにしてください。Bluetooth（クラシック）のアダプタは、先に設定でペアリングします。Bluetooth LEのアダプタ（iPhone対応のものに多い）は、ペアリングしないでください。",
    },
  },
  {
    when: /Bluetooth (?:adapter|Low Energy) (?:is )?not available/i,
    page: { en: "Bluetooth is off, or this device has none. Switch Bluetooth on and connect again.", ja: "Bluetoothがオフか、この端末では使えません。Bluetoothをオンにして、もう一度つないでください。" },
  },
  {
    when: /denied|disallowed|not allowed|permission|policy|globally disabled/i,
    page: {
      en: "The browser is not allowed to reach the adapter. Allow it in the settings of the browser and of your phone or computer (on Android: \"Nearby devices\"), then connect again.",
      ja: "ブラウザーに、アダプタへつなぐ許可がありません。ブラウザーと端末の設定（Androidでは「付近のデバイス」）で許可して、もう一度つないでください。",
    },
  },
  {
    when: /^No answer from this device/,
    page: {
      en: "The adapter does not answer. Check that the ignition is on, that the adapter is plugged in and its light is on, and that no other app is using it. Then connect again. If the list has two entries with its name, choose the other one.",
      ja: "アダプタが応答しません。イグニッションがONか、アダプタが挿さっていてランプがついているか、ほかのアプリが使っていないかを確かめて、もう一度つないでください。一覧に同じ名前が2つあるときは、もう一つのほうを選んでください。",
    },
  },
  {
    when: /^No connection within|open\(\) is already in progress|port is already open/i,
    page: {
      en: "The adapter does not take the connection. Unplug it, plug it back in, load this page again and connect once more.",
      ja: "アダプタが接続を受け付けません。アダプタを抜いて挿し直し、このページを読み込み直して、もう一度つないでください。",
    },
  },
  { when: /Failed to open serial port/i, page: CANNOT_OPEN },
];

/**
 * What the owner of the car can do next after this error. Undefined when nobody knows, or when the error says it itself;
 * on a page there is always something. `connection` is the one in use, as describe() of its transport names it: a timeout
 * alone does not tell how the adapter is connected.
 */
export function nextStep(message: string, connection = "", { lang = "en", where = "chat" }: { lang?: Lang; where?: "chat" | "terminal" | "page" } = {}): string | undefined {
  const known = <S extends { when: RegExp }>(steps: S[]) => steps.find(({ when }) => when.test(message));
  const ble = connection.startsWith("ble:") || message.includes("Bluetooth LE adapter");
  const step = known(WITH_ADVICE) ?? (ble && STOPPED_ANSWERING.test(message) ? BLE_STOPPED : known(STEPS));
  if (where === "page") return (known(ON_A_PAGE)?.page ?? step?.page ?? UNKNOWN)[lang];
  const text = step?.[lang];
  return typeof text === "function" ? text(where === "chat") : text;
}

/** The next step for the results of the tools. */
export const errorHint = (message: string, connection = ""): string | undefined => nextStep(message, connection);

/** The same next step for a command in a terminal. */
export function atTerminal(hint: string): string {
  const same = [BLE_STOPPED, ...STEPS].find(({ en }) => typeof en === "function" && en(true) === hint)?.en;
  return typeof same === "function" ? same(false) : hint;
}

/**
 * The next step after a failed request to clear codes, if it may have reached the car: some or all codes may be gone
 * already, so repeating it is not the next step. Undefined if the car was not reached; then errorHint is right.
 */
export function clearingHint(message: string): string | undefined {
  // An error names the request ("04"), except when the link drops while it is on its way.
  if (!/"04"|connection closed|did not accept the data|ECONNRESET/i.test(message)) return undefined;
  if (/UNABLE TO CONNECT|BUS INIT|not sent|unusable/i.test(message)) return undefined;
  return "It is not certain whether the codes were cleared. Read the codes again before you do anything else.";
}

/** What the check (check-car.ts) finds: is it the adapter or the car? */
export type Verdict = "no_adapter" | "adapter_lacks_commands" | "car_silent" | "partly" | "works";

/**
 * The same for the owner, on a page: what it is, then what to do next. A good adapter should not be sent back because of it, and nobody
 * should pay for something new. So none of these texts says "broken" or "buy", and a silent car means the ignition first.
 */
export const VERDICTS: Record<Verdict, Step["page"]> = {
  no_adapter: {
    en: "The adapter does not answer, so nothing can be said about the car yet. Check that the adapter is pushed in fully and its light is on, that the ignition is on, and that no other app is using it. Then connect again and stay close to it.",
    ja: "アダプタが応答しないため、車のことはまだ分かりません。アダプタが奥まで挿さっていてランプがついているか、イグニッションがONか、ほかのアプリが使っていないかを確かめて、近くでもう一度つないでください。",
  },
  adapter_lacks_commands: {
    en: "The reason seems to be the adapter, not the car: it lacks something that is needed here, like some low-cost copies. Check once more. If the result is the same, what is missing can only be read with another adapter, for example a borrowed one.",
    ja: "原因は車ではなく、アダプタのようです。安い互換品の一部のように、ここで必要な機能が足りません。もう一度確かめてください。また同じなら、読めなかったものは、別のアダプタでないと読めません。借りたものでもかまいません。",
  },
  car_silent: {
    en: "The adapter answers, but the car does not. First switch the ignition on (start button: press it, foot off the brake, until warning lights come on), push the adapter in fully and check again. Still silent? Try this adapter on another car, or a borrowed one on this car. Some cars never answer, such as many electric and old ones.",
    ja: "アダプタは応答しますが、車が答えません。まずイグニッションをONにし（スタートボタンの車は、ブレーキを踏まずに、警告灯がつくまで1〜2回押します）、アダプタを奥まで挿して、もう一度確かめてください。それでも答えなければ、このアダプタを別の車で試すか、借りたアダプタをこの車で試してください。多くの電気自動車や古い車のように、もともと答えない車もあります。",
  },
  partly: {
    en: "The adapter and the car understand each other, but not everything could be read. What was read can be used. Leave the ignition on, stay close to the adapter and check again. If the same part is missing again, another car or a borrowed adapter shows which of the two it is.",
    ja: "アダプタと車のやり取りはできていますが、読めなかったものがあります。読めた分は使えます。イグニッションをONにしたまま、アダプタの近くでもう一度確かめてください。また同じ所が読めなければ、このアダプタを別の車で試すか、借りたアダプタをこの車で試すと、どちらが原因か分かります。",
  },
  works: {
    en: "It works: this adapter and this car understand each other. That says nothing about the state of the car. For that, read its report.",
    ja: "このアダプタは、この車で使えます。車の状態は、この結果からは分かりません。レポートを読んで確かめてください。",
  },
};
/** Behind "it works", when the name of the adapter points to one. */
export const COPY_OF_THE_CHIP: Step["page"] = {
  en: " Going by its name, the adapter probably holds a copy of the chip; that alone is no fault.",
  ja: "名前から見ると、アダプタの中のチップはおそらく互換品ですが、それだけなら問題ありません。",
};
/** Behind "it lacks something", when the car was read all the same: for its report, that can be enough. */
export const WHAT_WAS_READ: Step["page"] = { en: " What was read can be used.", ja: "読めた分は使えます。" };
