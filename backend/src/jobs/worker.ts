import { lateFee } from '../services/lateFee';
import { Queue, Worker } from 'bullmq';
import { redis, prisma } from '../config';

export let lateFeeQueue: Queue | null = null;

try {
  lateFeeQueue = new Queue('late-fee-queue', { connection: redis });
} catch (err) {
  console.log('Redis offline, skipping BullMQ queue initialization for local fallback.');
}

export async function processOverdueRentals() {
  console.log('⏰ Running automated overdue rentals & late-fee scan...');

  const now = new Date();

  const overdueOrders = await prisma.order.findMany({
    where: {
      state: 'PICKED_UP',
      scheduled_return_at: { lt: now },
    },
    include: {
      order_items: {
        include: {
          product: {
            include: { late_fee_rules: true },
          },
        },
      },
      invoices: true,
    },
  });

  console.log(`Found ${overdueOrders.length} overdue orders needing processing.`);

  for (const order of overdueOrders) {
    await prisma.order.update({
      where: { id: order.id },
      data: { is_late: true },
    });

    const calculatedFee = lateFee(order, now);
    console.log(`Order ${order.id} is overdue. Calculated late fee: INR ${calculatedFee}`);
  }
}

export function startWorker() {
  try {
    const worker = new Worker(
      'late-fee-queue',
      async (job) => {
        if (job.name === 'scan-overdue') {
          await processOverdueRentals();
        }
      },
      { connection: redis }
    );

    worker.on('completed', (job) => {
      console.log(`Job ${job.id} completed successfully.`);
    });

    worker.on('failed', (job, err) => {
      console.error(`Job ${job?.id} failed with error:`, err);
    });

    if (lateFeeQueue) {
      lateFeeQueue.add(
        'scan-overdue',
        {},
        {
          repeat: {
            every: 60000,
          },
        }
      );
    }

    console.log('🚀 BullMQ Worker initialized and listening on late-fee-queue every 60s.');
  } catch (err) {
    console.log('Redis offline, background worker queue running in silent mode.');
  }
}

if (require.main === module) {
  startWorker();
}
