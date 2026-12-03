import { useTranslation } from "react-i18next";

export default function App() {
  const { t } = useTranslation();
  return <h1 className="p-4 text-xl font-semibold">{t("appName")}</h1>;
}
