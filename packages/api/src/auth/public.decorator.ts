import { SetMetadata } from '@nestjs/common';

// every route is signed in by the guard the app registers, and this is the one way to open one, so an open route is always a choice
export const PUBLIC_ROUTE = 'nudge:public-route';

export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(PUBLIC_ROUTE, true);
