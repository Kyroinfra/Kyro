// The only place the benchmark imports the API from. Loading './benchdb' first
// guarantees DATABASE_URL points at the bench database before the API reads its
// config, so no other file has to care about import order.
import './benchdb';

export * from 'kyro-api/bench';
