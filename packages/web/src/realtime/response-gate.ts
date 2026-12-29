// one response at a time, since asking for a second while the first runs is refused and the answer it was for is never said
export class ResponseGate {
  private active = false;
  private waiting = false;

  constructor(private readonly create: () => void) {}

  // a response began, whoever asked for it, the rep's own speech included
  started(): void {
    this.active = true;
  }

  finished(): void {
    this.active = false;
    if (!this.waiting) return;
    this.waiting = false;
    this.request();
  }

  request(): void {
    if (this.active) this.waiting = true;
    else {
      // held from the request, not from response.created, since two quick checked turns can both arrive before that acknowledgement
      this.active = true;
      this.create();
    }
  }

  // a heads-up only ever fills a silence, so it is refused rather than queued when a response runs or one is waiting
  tryAside(create: () => void): boolean {
    if (this.active || this.waiting) return false;
    this.active = true;
    create();
    return true;
  }

  withdraw(): void {
    this.waiting = false;
  }
}
