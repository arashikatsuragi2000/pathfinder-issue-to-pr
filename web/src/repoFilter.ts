/** IssueのURLから `owner/name` を取り出す。大文字と小文字は区別しないため小文字にして返す */
export const repoOfUrl = (url: string) => {
  const m = /github\.com\/([^/]+\/[^/]+)\/issues\/\d+/.exec(url);
  return m?.[1]?.toLowerCase();
};

/** 選択中のリポジトリ(空文字は「すべて」)に、このIssueのURLが含まれるか */
export const inRepo = (url: string, repo: string) => repo === "" || repoOfUrl(url) === repo.toLowerCase();
