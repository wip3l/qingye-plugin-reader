export function getAiSuperResOverview() {
  const summary = qingye.aiSuperRes.getSummary();
  const env = qingye.env.info();
  return { summary, env };
}

export function openComicSettingsAction() {
  qingye.aiSuperRes.openRoute('ComicSettings');
  return '已打开漫画设置';
}

export function openPdfSettingsAction() {
  qingye.aiSuperRes.openRoute('PdfSettings');
  return '已打开 PDF 设置';
}

export function openTicketAlbumAction() {
  qingye.aiSuperRes.openRoute('TicketAlbum');
  return '已打开票夹';
}
