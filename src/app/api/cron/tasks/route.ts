import { runTaskCronBatch } from '@/lib/tasks/cron';

export const maxDuration = 300;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return Response.json({ error: '未授权' }, { status: 401 });
  }

  try {
    return Response.json(await runTaskCronBatch());
  } catch (error) {
    console.error('[cron] 任务批处理失败', error);
    return Response.json({ error: '任务批处理失败' }, { status: 500 });
  }
}
