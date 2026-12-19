"""Links from a verse to its page on valmikiramayan.net (same URL scheme as ramayana_verses.py)."""

SOURCE_SITE = {"Bala": ("baala", "bala"), "Ayodhya": ("ayodhya", "ayodhya"), "Aranya": ("aranya", "aranya"),
               "Kishkindha": ("kish", "kishkindha"), "Sundara": ("sundara", "sundara"), "Yuddha": ("yuddha", "yuddha")}


def source_url(kanda, sarga):
    if kanda not in SOURCE_SITE or not str(sarga).isdigit():
        return None
    folder, prefix = SOURCE_SITE[kanda]
    n = int(sarga)
    page = f"{prefix}_5F{n}_frame.htm" if n in (25, 40) else f"{prefix}_{n}_frame.htm"
    return f"https://www.valmikiramayan.net/utf8/{folder}/sarga{n}/{page}"
