import { resetStore } from '../src/common/store.js';
import { seed } from '../src/config/config.js';
import '../src/models.js';

resetStore();
seed();
console.log('Demo database reset to seed state.');
