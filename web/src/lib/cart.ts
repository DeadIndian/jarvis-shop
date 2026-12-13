/** Safari will not play a reply that is still arriving, so it gets the whole clip. */
export const canStream = !/iPhone|iPad|iPod|^((?!chrome|android).)*safari/i.test(navigator.userAgent);

/** The languages the voice can answer in. */
export const LANGS: [string, string][] = [["en-IN", "English"], ["hi-IN", "हिन्दी"], ["te-IN", "తెలుగు"], ["ta-IN", "தமிழ்"], ["kn-IN", "ಕನ್ನಡ"], ["ml-IN", "മലയാളം"], ["mr-IN", "मराठी"], ["bn-IN", "বাংলা"], ["gu-IN", "ગુજરાતી"], ["pa-IN", "ਪੰਜਾਬੀ"], ["od-IN", "ଓଡ଼ିଆ"]];
