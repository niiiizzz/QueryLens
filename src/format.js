import { formatDialect, postgresql } from "sql-formatter";
export function formatSQLText(text) {
  return formatDialect(text, {
    dialect: postgresql,
    keywordCase: "upper",
    tabWidth: 2,
  });
}
